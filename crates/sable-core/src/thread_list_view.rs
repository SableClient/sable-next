//! A room's threads as a view the core keeps current and pushes to the frontend: the
//! roots, their latest replies and which ones are unread.

use std::collections::{HashMap, VecDeque};
use std::future::pending;
use std::time::Duration;

use futures_util::StreamExt;
use futures_util::future::join_all;
use futures_util::stream::{self, FuturesUnordered};
use matrix_sdk::event_cache::{EventCache, RoomEventCacheGenericUpdate};
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId, OwnedUserId, RoomId, UserId};
use matrix_sdk_ui::sync_service::State as SyncState;
use serde::Serialize;
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::{mpsc, oneshot};
use web_time::Instant;

use crate::protocol::{
    CoreEvent, RpcCode, RpcError, SubscriptionId, ThreadPreviewsView, ThreadReceiptView,
    ThreadReplyView, ThreadUnreadView, ThreadsChange, ThreadsStatusView, TimelineItemView,
};
use crate::thread_sidebar_view::ACTIVITY_WINDOW_MS;
use crate::view::list_diff;
use crate::view_task::Deadline;
use crate::{SignedIn, SubscriptionKind, now_ms};

/// The rest arrives as `threads_view_diff` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeThreadsOk {
    pub subscription: SubscriptionId,
    pub roots: Vec<TimelineItemView>,
    pub status: ThreadsStatusView,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire]
pub struct ThreadReadDiagnostics {
    pub root_event_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typegen", specta(optional, type = Option<specta_typescript::Number>))]
    pub receipt_timestamp: Option<u64>,
    #[serde(flatten)]
    pub read: TimelineReadDiagnostics,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire]
pub struct TimelineReadDiagnostics {
    pub unread: u32,
    pub notifying: u32,
    pub highlight: u32,
    pub receipt_event_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire]
pub struct UnreadDiagnosticsView {
    pub main: TimelineReadDiagnostics,
    pub server_notifications: u32,
    pub server_highlights: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typegen", specta(optional, type = Option<specta_typescript::Number>))]
    pub unthreaded_receipt_timestamp: Option<u64>,
    pub threads: Vec<ThreadReadDiagnostics>,
}

const REFRESH_DELAY: Duration = Duration::from_millis(250);
/// Without previews only the unread count shows, and every message in the room asks for a
/// refresh.
const COUNT_REFRESH_INTERVAL: Duration = Duration::from_secs(5);
const MAX_COUNTED: usize = 12;
const COUNT_CONCURRENCY: usize = 4;
const LATEST_BATCH: usize = 50;

/// The next page with `more`, the pages already listed again without.
#[derive(Debug, Default)]
pub(crate) struct Load {
    more: bool,
    done: Option<oneshot::Sender<Result<(), RpcError>>>,
}

impl Load {
    fn finish(self, result: Result<(), RpcError>) {
        if let Some(done) = self.done {
            let _: Result<(), _> = done.send(result);
        }
    }
}

#[derive(Debug)]
pub(crate) enum ThreadsCommand {
    Load(Load),
    Previews(ThreadPreviewsView),
    /// Without a reply, the thread is read up to its latest one.
    MarkRead {
        root_id: OwnedEventId,
        reply: Option<(OwnedEventId, u64)>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Mark {
    event_id: String,
    timestamp: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CountTarget {
    root: OwnedEventId,
    latest: String,
    receipt: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum Job {
    Load {
        from: Option<String>,
        pages: usize,
        more: bool,
    },
    Reads {
        load: u64,
        roots: Vec<OwnedEventId>,
    },
    Latest {
        load: u64,
        ids: Vec<OwnedEventId>,
    },
    Count {
        cutoff: u64,
        targets: Vec<CountTarget>,
    },
}

type Page = (Vec<TimelineItemView>, Option<String>);

enum Done {
    Loaded {
        more: bool,
        page: Result<Page, RpcError>,
    },
    Reads {
        load: u64,
        reads: Result<UnreadDiagnosticsView, RpcError>,
    },
    Latest {
        load: u64,
        items: Vec<TimelineItemView>,
    },
    Counted(Vec<(CountTarget, u32)>),
}

#[derive(Default)]
struct Shown {
    roots: Vec<TimelineItemView>,
    latest: Vec<TimelineItemView>,
    unread: Vec<ThreadUnreadView>,
    receipts: Vec<ThreadReceiptView>,
    status: ThreadsStatusView,
}

struct ThreadList {
    user: OwnedUserId,
    opened_at: u64,
    previews: ThreadPreviewsView,
    roots: Vec<TimelineItemView>,
    latest: Vec<TimelineItemView>,
    reads: Option<UnreadDiagnosticsView>,
    /// What was read on this page, ahead of the receipts.
    marks: HashMap<OwnedEventId, Mark>,
    counted: HashMap<OwnedEventId, (CountTarget, u32)>,
    next_batch: Option<String>,
    pages: usize,
    /// Tells the answers about the current roots from late ones.
    load: u64,
    loading: bool,
    failed: bool,
    shown: Shown,
}

fn root_key(root: &TimelineItemView) -> &str {
    root.event_id.as_ref().map_or(&root.id, |id| id.as_str())
}

fn latest_id(root: &TimelineItemView) -> Option<&str> {
    root.thread_summary.as_ref()?.latest_event_id.as_deref()
}

/// Counts from the latest reply back to the first one already read.
fn unread_replies(
    replies: &[ThreadReplyView],
    receipt_id: Option<&str>,
    user: &UserId,
    cutoff: u64,
) -> u32 {
    let unread = replies
        .iter()
        .take_while(|reply| {
            receipt_id != Some(reply.event_id.as_str())
                && reply.sender != user.as_str()
                && reply.timestamp > cutoff
        })
        .count();
    u32::try_from(unread).unwrap_or(u32::MAX)
}

impl ThreadList {
    fn new(user: OwnedUserId, previews: ThreadPreviewsView, opened_at: u64) -> Self {
        Self {
            user,
            opened_at,
            previews,
            roots: Vec::new(),
            latest: Vec::new(),
            reads: None,
            marks: HashMap::new(),
            counted: HashMap::new(),
            next_batch: None,
            pages: 1,
            load: 0,
            loading: false,
            failed: false,
            shown: Shown::default(),
        }
    }

    fn start_load(&mut self, more: bool) -> Option<Job> {
        if more && self.next_batch.is_none() {
            return None;
        }
        self.loading = more || self.roots.is_empty();
        self.failed = false;
        Some(Job::Load {
            from: self.next_batch.clone().filter(|_| more),
            pages: if more { 1 } else { self.pages },
            more,
        })
    }

    fn loaded(&mut self, more: bool, page: Result<Page, RpcError>) -> Vec<Job> {
        self.loading = false;
        let (roots, next_batch) = match page {
            Ok(page) => page,
            Err(error) => {
                tracing::debug!(?error, "threads unavailable");
                self.failed = true;
                return Vec::new();
            }
        };
        if more {
            self.pages += 1;
        } else {
            self.roots.clear();
        }
        for root in roots {
            let known = self
                .roots
                .iter_mut()
                .find(|known| root_key(known) == root_key(&root));
            match known {
                Some(known) => *known = root,
                None => self.roots.push(root),
            }
        }
        self.next_batch = next_batch;
        self.load += 1;
        let reads = Job::Reads {
            load: self.load,
            roots: self
                .roots
                .iter()
                .filter_map(|root| root.event_id.clone())
                .collect(),
        };
        std::iter::once(reads).chain(self.latest_job()).collect()
    }

    fn latest_job(&self) -> Option<Job> {
        let ids: Vec<_> = self
            .roots
            .iter()
            .filter_map(|root| root.thread_summary.as_ref())
            .filter(|summary| match self.previews {
                ThreadPreviewsView::None => false,
                ThreadPreviewsView::Missing => {
                    summary.latest_body.as_deref().is_none_or(str::is_empty)
                }
                ThreadPreviewsView::All => true,
            })
            .filter_map(|summary| OwnedEventId::try_from(summary.latest_event_id.as_deref()?).ok())
            .collect();
        (!ids.is_empty()).then_some(Job::Latest {
            load: self.load,
            ids,
        })
    }

    fn set_previews(&mut self, previews: ThreadPreviewsView) -> Option<Job> {
        if previews == self.previews {
            return None;
        }
        self.previews = previews;
        self.latest_job()
    }

    fn mark_read(&mut self, root_id: OwnedEventId, reply: Option<(OwnedEventId, u64)>) {
        let mark = if let Some((event_id, timestamp)) = reply {
            Mark {
                event_id: event_id.to_string(),
                timestamp,
            }
        } else {
            let root = self
                .roots
                .iter()
                .find(|root| root.event_id.as_ref() == Some(&root_id));
            Mark {
                event_id: root
                    .and_then(latest_id)
                    .unwrap_or(root_id.as_str())
                    .to_owned(),
                timestamp: root.map_or_else(now_ms, |root| self.activity(root)),
            }
        };
        if self
            .marks
            .get(&root_id)
            .is_none_or(|known| mark.timestamp >= known.timestamp)
        {
            self.marks.insert(root_id, mark);
        }
    }

    fn done(&mut self, done: Done) -> Vec<Job> {
        match done {
            Done::Loaded { more, page } => return self.loaded(more, page),
            Done::Reads { load, reads } if load == self.load => match reads {
                Ok(reads) => {
                    self.reads = Some(reads);
                    return self.count_job().into_iter().collect();
                }
                Err(error) => tracing::debug!(?error, "thread receipts unavailable"),
            },
            Done::Latest { load, items } if load == self.load => self.latest = items,
            Done::Counted(counts) => {
                for (target, count) in counts {
                    self.counted.insert(target.root.clone(), (target, count));
                }
            }
            Done::Reads { .. } | Done::Latest { .. } => {}
        }
        Vec::new()
    }

    fn latest_of(&self, root: &TimelineItemView) -> Option<&TimelineItemView> {
        let id = latest_id(root)?;
        self.latest
            .iter()
            .find(|item| item.event_id.as_ref().is_some_and(|event| event == id))
    }

    fn activity(&self, root: &TimelineItemView) -> u64 {
        root.thread_summary
            .as_ref()
            .and_then(|summary| summary.latest_timestamp)
            .or_else(|| self.latest_of(root).map(|latest| latest.timestamp))
            .unwrap_or(root.timestamp)
    }

    fn by_activity(&self) -> Vec<&TimelineItemView> {
        let mut roots: Vec<_> = self.roots.iter().collect();
        roots.sort_by_cached_key(|root| std::cmp::Reverse(self.activity(root)));
        roots
    }

    fn receipt(&self, root_id: &OwnedEventId) -> Option<&ThreadReadDiagnostics> {
        self.reads
            .as_ref()?
            .threads
            .iter()
            .find(|thread| thread.root_event_id == root_id.as_str())
    }

    fn cutoff(&self) -> u64 {
        let receipt = self
            .reads
            .as_ref()
            .and_then(|reads| reads.unthreaded_receipt_timestamp);
        self.opened_at
            .saturating_sub(ACTIVITY_WINDOW_MS)
            .max(receipt.unwrap_or(0))
    }

    /// `None` when the thread is read, or not known to be unread yet.
    fn unread(&self, root: &TimelineItemView) -> Option<ThreadUnreadView> {
        self.reads.as_ref()?;
        let root_id = root.event_id.as_ref()?;
        let summary = root.thread_summary.as_ref();
        let latest_id = latest_id(root);
        let activity = self.activity(root);
        let receipt = self.receipt(root_id);
        let receipt_id = receipt.and_then(|receipt| receipt.read.receipt_event_id.as_deref());
        let mark = self.marks.get(root_id);

        if activity <= self.cutoff() || mark.is_some_and(|mark| activity <= mark.timestamp) {
            return None;
        }
        if latest_id.is_some()
            && (latest_id == receipt_id || latest_id == mark.map(|mark| mark.event_id.as_str()))
        {
            return None;
        }
        let sender = summary
            .and_then(|summary| summary.latest_sender.as_deref())
            .or_else(|| self.latest_of(root)?.sender.as_ref().map(|id| id.as_str()));
        if sender == Some(self.user.as_str()) {
            return None;
        }

        let known = receipt.map_or(0, |receipt| receipt.read.unread);
        let nothing_new = if receipt_id.is_some() {
            let read_at = receipt.and_then(|receipt| receipt.receipt_timestamp);
            read_at.is_some_and(|read_at| activity <= read_at)
                || (known == 0 && latest_id.is_none())
        } else {
            latest_id.is_none() && root.is_own
        };
        let counted = self
            .counted
            .get(root_id)
            .filter(|(target, _)| {
                latest_id == Some(target.latest.as_str()) && receipt_id == target.receipt.as_deref()
            })
            .map(|(_, count)| *count);
        if nothing_new || counted == Some(0) {
            return None;
        }

        let single = latest_id.is_some() && summary.is_some_and(|summary| summary.num_replies == 1);
        Some(ThreadUnreadView {
            root_id: root_id.clone(),
            fresh: receipt_id.is_none(),
            replies: if known > 0 {
                known
            } else {
                counted.unwrap_or_else(|| u32::from(single))
            },
        })
    }

    /// The unread threads whose number of replies neither the receipts nor the summary tell.
    fn count_job(&self) -> Option<Job> {
        let targets: Vec<_> = self
            .by_activity()
            .into_iter()
            .filter(|root| self.unread(root).is_some())
            .filter_map(|root| {
                let summary = root.thread_summary.as_ref()?;
                let root_id = root.event_id.clone()?;
                let receipt = self.receipt(&root_id);
                if summary.num_replies <= 1
                    || receipt.is_some_and(|receipt| receipt.read.unread > 0)
                {
                    return None;
                }
                let target = CountTarget {
                    latest: summary.latest_event_id.clone()?,
                    receipt: receipt.and_then(|receipt| receipt.read.receipt_event_id.clone()),
                    root: root_id,
                };
                let counted = self.counted.get(&target.root);
                counted
                    .is_none_or(|(known, _)| *known != target)
                    .then_some(target)
            })
            .take(MAX_COUNTED)
            .collect();
        (!targets.is_empty()).then(|| Job::Count {
            cutoff: self.cutoff(),
            targets,
        })
    }

    fn receipts(&self) -> Vec<ThreadReceiptView> {
        let threads = self.reads.iter().flat_map(|reads| &reads.threads);
        threads
            .filter(|thread| thread.read.receipt_event_id.is_some() || thread.read.unread > 0)
            .map(|thread| ThreadReceiptView {
                root_id: thread.root_event_id.clone(),
                unread: thread.read.unread > 0,
            })
            .collect()
    }

    fn flush(&mut self) -> Option<ThreadsChange> {
        let next = Shown {
            roots: self.by_activity().into_iter().cloned().collect(),
            latest: self.latest.clone(),
            unread: self
                .roots
                .iter()
                .filter_map(|root| self.unread(root))
                .collect(),
            receipts: self.receipts(),
            status: ThreadsStatusView {
                loading: self.loading,
                failed: self.failed,
                has_more: self.next_batch.is_some(),
            },
        };
        let shown = std::mem::replace(&mut self.shown, next);
        let next = &self.shown;
        let change = ThreadsChange {
            roots: list_diff(&shown.roots, &next.roots, root_key),
            latest: list_diff(&shown.latest, &next.latest, root_key),
            unread: (shown.unread != next.unread).then(|| next.unread.clone()),
            receipts: (shown.receipts != next.receipts).then(|| next.receipts.clone()),
            status: next.status,
        };
        let changed = !change.roots.is_empty()
            || !change.latest.is_empty()
            || change.unread.is_some()
            || change.receipts.is_some()
            || shown.status != change.status;
        changed.then_some(change)
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_threads(
        &self,
        room_id: OwnedRoomId,
        previews: ThreadPreviewsView,
    ) -> Result<SubscribeThreadsOk, RpcError> {
        let updates = self
            .client()
            .event_cache()
            .map(EventCache::subscribe_to_room_generic_updates);
        let user = self
            .client()
            .user_id()
            .map(ToOwned::to_owned)
            .ok_or(RpcCode::NotLoggedIn)?;
        let subscription = self.core().allocate_subscription();
        let (sender, commands) = mpsc::unbounded_channel();

        let mut list = ThreadList::new(user, previews, now_ms());
        let page = read_pages(self, &room_id, None, 1).await;
        let jobs = list.loaded(false, page);
        list.flush();
        let roots = list.shown.roots.clone();
        let status = list.shown.status;

        self.register_view_as(
            subscription,
            SubscriptionKind::Threads(sender),
            |session| async move {
                run(
                    &session,
                    subscription,
                    &room_id,
                    list,
                    jobs,
                    commands,
                    updates,
                )
                .await;
            },
        )?;
        Ok(SubscribeThreadsOk {
            subscription,
            roots,
            status,
        })
    }

    pub(crate) fn command_threads(
        &self,
        subscription: SubscriptionId,
        command: ThreadsCommand,
    ) -> Result<(), RpcError> {
        let subscriptions = self.state().subscriptions.open.lock();
        match subscriptions.get(&subscription).map(|open| &open.kind) {
            Some(SubscriptionKind::Threads(commands)) => commands
                .send(command)
                .map_err(|_| RpcCode::UnknownSubscription.into()),
            _ => Err(RpcCode::UnknownSubscription.into()),
        }
    }

    pub(crate) async fn load_threads(
        &self,
        subscription: SubscriptionId,
        more: bool,
    ) -> Result<(), RpcError> {
        let (done, loaded) = oneshot::channel();
        self.command_threads(
            subscription,
            ThreadsCommand::Load(Load {
                more,
                done: Some(done),
            }),
        )?;
        loaded
            .await
            .unwrap_or_else(|_| Err(RpcCode::UnknownSubscription.into()))
    }
}

async fn read_pages(
    session: &SignedIn,
    room_id: &OwnedRoomId,
    mut from: Option<String>,
    pages: usize,
) -> Result<Page, RpcError> {
    let mut roots = Vec::new();
    for _ in 0..pages {
        let page = session.list_thread_roots(room_id, from, false).await?;
        roots.extend(page.roots);
        from = page.next_batch;
        if from.is_none() {
            break;
        }
    }
    Ok((roots, from))
}

async fn run_job(session: &SignedIn, room_id: &OwnedRoomId, user: &UserId, job: Job) -> Done {
    match job {
        Job::Load { from, pages, more } => Done::Loaded {
            more,
            page: read_pages(session, room_id, from, pages).await,
        },
        Job::Reads { load, roots } => Done::Reads {
            load,
            reads: session.unread_diagnostics(room_id, roots).await,
        },
        Job::Latest { load, ids } => {
            let batches = ids
                .chunks(LATEST_BATCH)
                .map(|batch| session.event_items(room_id, batch));
            Done::Latest {
                load,
                items: join_all(batches)
                    .await
                    .into_iter()
                    .filter_map(|batch| {
                        batch
                            .inspect_err(|error| {
                                tracing::debug!(?error, "thread previews unavailable");
                            })
                            .ok()
                    })
                    .flatten()
                    .collect(),
            }
        }
        Job::Count { cutoff, targets } => {
            let counts = stream::iter(targets.into_iter().map(|target| async move {
                match session.thread_replies(room_id, &target.root, 50).await {
                    Ok(replies) if !replies.is_empty() => {
                        let receipt = target.receipt.as_deref();
                        let count = unread_replies(&replies, receipt, user, cutoff);
                        Some((target, count))
                    }
                    Ok(_) => None,
                    Err(error) => {
                        tracing::debug!(?error, "thread unread count unavailable");
                        None
                    }
                }
            }))
            .buffer_unordered(COUNT_CONCURRENCY)
            .filter_map(std::future::ready)
            .collect()
            .await;
            Done::Counted(counts)
        }
    }
}

async fn room_changed(
    updates: &mut Option<broadcast::Receiver<RoomEventCacheGenericUpdate>>,
    room_id: &RoomId,
) {
    let Some(updates) = updates else {
        return pending().await;
    };
    loop {
        match updates.recv().await {
            Ok(update) if update.room_id == room_id => return,
            Ok(_) => {}
            Err(RecvError::Lagged(_)) => return,
            Err(RecvError::Closed) => return pending().await,
        }
    }
}

async fn run(
    session: &SignedIn,
    subscription: SubscriptionId,
    room_id: &OwnedRoomId,
    mut list: ThreadList,
    opened: Vec<Job>,
    mut commands: mpsc::UnboundedReceiver<ThreadsCommand>,
    mut updates: Option<broadcast::Receiver<RoomEventCacheGenericUpdate>>,
) {
    let user = list.user.clone();
    let mut sync = session.sync_service().state();
    let mut refresh_at = Deadline::default();
    let mut loaded_at = Instant::now();
    let mut loads = VecDeque::new();
    let mut loading: Option<Load> = None;
    let mut jobs = FuturesUnordered::new();
    let start = |job| run_job(session, room_id, &user, job);
    jobs.extend(opened.into_iter().map(start));

    loop {
        tokio::select! {
            command = commands.recv() => match command {
                Some(ThreadsCommand::Load(load)) => loads.push_back(load),
                Some(ThreadsCommand::Previews(previews)) => {
                    jobs.extend(list.set_previews(previews).map(start));
                }
                Some(ThreadsCommand::MarkRead { root_id, reply }) => list.mark_read(root_id, reply),
                None => return,
            },
            () = room_changed(&mut updates, room_id) => {
                let wait = if list.previews == ThreadPreviewsView::None {
                    COUNT_REFRESH_INTERVAL.saturating_sub(loaded_at.elapsed())
                } else {
                    Duration::ZERO
                };
                refresh_at.request(wait.max(REFRESH_DELAY));
                continue;
            }
            state = sync.next() => match state {
                Some(SyncState::Running) if list.failed => refresh_at.request(REFRESH_DELAY),
                Some(_) => {}
                None => return,
            },
            () = refresh_at.due() => {
                refresh_at.clear();
                if loads.iter().all(|load| load.more) {
                    loads.push_back(Load::default());
                }
            }
            Some(done) = jobs.next() => {
                if let Done::Loaded { page, .. } = &done
                    && let Some(load) = loading.take()
                {
                    load.finish(page.as_ref().map(drop).map_err(Clone::clone));
                }
                jobs.extend(list.done(done).into_iter().map(start));
            }
        }
        while loading.is_none()
            && let Some(load) = loads.pop_front()
        {
            if let Some(job) = list.start_load(load.more) {
                loaded_at = Instant::now();
                loading = Some(load);
                jobs.push(start(job));
            } else {
                load.finish(Ok(()));
            }
        }
        if let Some(change) = list.flush() {
            session.emit_if_current(CoreEvent::ThreadsViewDiff {
                subscription,
                change,
            });
        }
    }
}

#[cfg(test)]
#[path = "thread_list_view_tests.rs"]
mod tests;
