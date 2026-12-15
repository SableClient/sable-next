//! The threads the sidebar lists, as a view the core keeps current and pushes to the
//! frontend: the ones this account took part in or was mentioned in, the pinned and
//! dismissed ones, and the root events they are titled from.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use futures_util::StreamExt;
use futures_util::future::join_all;
use futures_util::stream::FuturesUnordered;
use matrix_sdk::ruma::{
    MilliSecondsSinceUnixEpoch, OwnedEventId, OwnedRoomId, OwnedUserId, UserId,
};
use matrix_sdk_ui::sync_service::State as SyncState;
use tokio::sync::broadcast::{self, error::RecvError};
use web_time::Instant;

use crate::SignedIn;
use crate::account_documents::apply_thread_sidebar_flag;
use crate::api::notifications::InboxFilter;
use crate::api::timeline::SubscribeThreadSidebarOk;
use crate::inbox::InboxScope;
use crate::protocol::{
    CoreEvent, InboxItemView, RpcCode, RpcError, SubscriptionId, ThreadMentionView,
    ThreadSidebarChange, ThreadSidebarView, ThreadSummaryView, TimelineItemView,
};
use crate::view_task::{Deadline, RELOAD_DELAY};

const MAX_REQUESTS: usize = 3;
const GAP_RECHECK: Duration = Duration::from_mins(5);
const MAX_GAP_RECHECK: Duration = Duration::from_hours(1);
const MAX_DISCOVERY_PAGES: usize = 5;
const MENTION_LIMIT: u32 = 200;
const DETAIL_BATCH: usize = 50;
pub(crate) const ACTIVITY_WINDOW_MS: u64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub(crate) enum ThreadSidebarSignal {
    /// The stored pinned and dismissed lists changed, possibly from another device.
    Document,
    /// A thread reply arrived through sync.
    Reply {
        room_id: OwnedRoomId,
        root_id: OwnedEventId,
        sender: OwnedUserId,
        timestamp: u64,
    },
    /// A sync left a hole in the timeline of `room_id`, or in every room when `None`.
    Gap { room_id: Option<OwnedRoomId> },
    /// The notification inbox changed.
    Inbox,
    /// A write by this device is starting, applied without waiting for it.
    Write {
        room_id: OwnedRoomId,
        event_id: OwnedEventId,
        pin: bool,
        enabled: bool,
    },
    /// The write ended with the document it left behind, or `None` when it failed.
    Written { result: Option<ThreadSidebarView> },
    Discover {
        subscription: SubscriptionId,
        room_ids: Vec<OwnedRoomId>,
        include_active: bool,
    },
}

impl SignedIn {
    /// A broadcast nobody listens to costs nothing, so a session without the sidebar is free.
    pub(crate) fn signal_thread_sidebar(&self, signal: ThreadSidebarSignal) {
        let _ = self.state().thread_sidebar_signals.send(signal);
    }

    /// Listening starts before the document is read, so a change during the read is
    /// applied on top of it rather than lost.
    pub(crate) async fn subscribe_thread_sidebar(
        &self,
    ) -> Result<SubscribeThreadSidebarOk, RpcError> {
        let signals = self.state().thread_sidebar_signals.subscribe();
        let subscription = self.core().allocate_subscription();
        let user = self
            .client()
            .user_id()
            .map(ToOwned::to_owned)
            .ok_or(RpcCode::NotLoggedIn)?;
        let read = self.thread_sidebar().await;
        let failed = read.is_err();
        let sidebar = read.unwrap_or_else(|error| {
            tracing::debug!(?error, "thread sidebar document unavailable");
            ThreadSidebarView::default()
        });

        let document = sidebar.clone();
        self.register_view(subscription, |session| async move {
            run(&session, subscription, user, signals, document, failed).await;
        })?;
        Ok(SubscribeThreadSidebarOk {
            subscription,
            sidebar,
        })
    }

    pub(crate) fn discover_threads(
        &self,
        subscription: SubscriptionId,
        room_ids: Vec<OwnedRoomId>,
        include_active: bool,
    ) -> Result<(), RpcError> {
        if !self
            .state()
            .subscriptions
            .lock()
            .contains_key(&subscription)
        {
            return Err(RpcCode::UnknownSubscription.into());
        }
        self.signal_thread_sidebar(ThreadSidebarSignal::Discover {
            subscription,
            room_ids,
            include_active,
        });
        Ok(())
    }
}

fn now_ms() -> u64 {
    MilliSecondsSinceUnixEpoch::now().0.into()
}

fn activity(root: &TimelineItemView) -> u64 {
    root.thread_summary
        .as_ref()
        .and_then(|summary| summary.latest_timestamp)
        .unwrap_or(root.timestamp)
}

fn revision(summary: &ThreadSummaryView) -> String {
    format!(
        "{}:{}",
        summary.num_replies,
        summary.latest_event_id.as_deref().unwrap_or_default()
    )
}

#[derive(Debug, PartialEq, Eq)]
enum Standing {
    Listed,
    /// The server says the account took part, but the latest reply is not its own, so the
    /// replies are read to check.
    Candidate {
        revision: String,
    },
    Skipped,
}

fn standing(root: &TimelineItemView, user: &UserId, cutoff: u64) -> Standing {
    let Some(summary) = &root.thread_summary else {
        return Standing::Skipped;
    };
    if root.event_id.is_none() || activity(root) <= cutoff || summary.num_replies == 0 {
        return Standing::Skipped;
    }
    if root.is_own || summary.latest_sender.as_deref() == Some(user.as_str()) {
        Standing::Listed
    } else if summary.current_user_participated == Some(true) && summary.num_replies > 1 {
        Standing::Candidate {
            revision: revision(summary),
        }
    } else {
        Standing::Skipped
    }
}

/// Where to read on from, if anywhere. Threads come newest first, so a page that reaches
/// activity older than the window is the last one worth reading.
fn next_page(
    roots: &[TimelineItemView],
    next_batch: Option<String>,
    from: Option<&String>,
    cutoff: u64,
) -> Option<String> {
    let oldest = roots
        .last()
        .and_then(|root| root.thread_summary.as_ref())
        .and_then(|summary| summary.latest_timestamp);
    if oldest.is_some_and(|oldest| oldest <= cutoff) || next_batch.as_ref() == from {
        None
    } else {
        next_batch
    }
}

fn is_participant(replies: &[crate::protocol::ThreadReplyView], user: &UserId) -> bool {
    replies.is_empty() || replies.iter().any(|reply| reply.sender == user.as_str())
}

#[derive(Debug)]
struct GapBackoff {
    wait: Duration,
}

impl GapBackoff {
    const fn new() -> Self {
        Self { wait: GAP_RECHECK }
    }

    const fn found(&mut self) {
        self.wait = GAP_RECHECK;
    }

    fn missed(&mut self) {
        self.wait = (self.wait * 2).min(MAX_GAP_RECHECK);
    }
}

type Mentions = HashMap<OwnedRoomId, HashMap<OwnedEventId, Mention>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Mention {
    timestamp: u64,
    unread: bool,
}

fn mention_rows(items: &[InboxItemView], cutoff: u64) -> Mentions {
    let mut rooms = Mentions::new();
    for item in items {
        let Some(root) = &item.thread_root else {
            continue;
        };
        if item.ts <= cutoff {
            continue;
        }
        let (Ok(origin), Ok(thread)) = (
            OwnedRoomId::try_from(item.room_id.as_str()),
            OwnedEventId::try_from(root.as_str()),
        ) else {
            continue;
        };
        rooms
            .entry(origin)
            .or_default()
            .entry(thread)
            .and_modify(|known| {
                known.timestamp = known.timestamp.max(item.ts);
                known.unread |= !item.read;
            })
            .or_insert(Mention {
                timestamp: item.ts,
                unread: !item.read,
            });
    }
    rooms
}

type Verdicts = HashMap<OwnedEventId, (String, bool)>;

#[derive(Default)]
struct Discovered {
    listed: HashMap<OwnedEventId, u64>,
    roots: Vec<TimelineItemView>,
    verdicts: Verdicts,
}

async fn discover(
    session: &SignedIn,
    room_id: &OwnedRoomId,
    user: &UserId,
    cutoff: u64,
    known: &Verdicts,
) -> Result<Discovered, RpcError> {
    let mut found = Discovered::default();
    let mut candidates = Vec::new();
    let mut from: Option<String> = None;
    let mut pages = 0;
    loop {
        pages += 1;
        let page = session
            .list_thread_roots(room_id, from.clone(), true)
            .await?;
        for root in &page.roots {
            let Some(thread) = root.event_id.clone() else {
                continue;
            };
            match standing(root, user, cutoff) {
                Standing::Listed => {
                    found.listed.insert(thread, activity(root));
                }
                Standing::Candidate { revision } => {
                    candidates.push((thread, activity(root), revision));
                }
                Standing::Skipped => {}
            }
        }
        let next = next_page(&page.roots, page.next_batch, from.as_ref(), cutoff);
        found.roots.extend(page.roots);
        match next {
            Some(next) if pages < MAX_DISCOVERY_PAGES => from = Some(next),
            _ => break,
        }
    }

    let verified = join_all(candidates.into_iter().map(
        |(root_id, timestamp, revision)| async move {
            if let Some((seen, participated)) = known.get(&root_id)
                && *seen == revision
            {
                return (root_id, timestamp, revision, Some(*participated));
            }
            let verdict = session
                .thread_replies(room_id, &root_id, 50)
                .await
                .ok()
                .map(|replies| is_participant(&replies, user));
            (root_id, timestamp, revision, verdict)
        },
    ))
    .await;
    for (root_id, timestamp, revision, verdict) in verified {
        match verdict {
            Some(participated) => {
                if participated {
                    found.listed.insert(root_id.clone(), timestamp);
                }
                found.verdicts.insert(root_id, (revision, participated));
            }
            None => {
                found.listed.insert(root_id, timestamp);
            }
        }
    }
    Ok(found)
}

enum Job {
    Document {
        epoch: u64,
    },
    Mentions {
        cutoff: u64,
    },
    Load {
        room_id: OwnedRoomId,
        include_active: bool,
        started: u64,
        gap_check: bool,
        verdicts: Verdicts,
    },
    Details {
        room_id: OwnedRoomId,
        ids: Vec<OwnedEventId>,
    },
}

enum Done {
    Document {
        epoch: u64,
        result: Result<ThreadSidebarView, RpcError>,
    },
    Mentions(Result<Mentions, RpcError>),
    Load {
        room_id: OwnedRoomId,
        started: u64,
        gap_check: bool,
        result: Result<Option<Discovered>, RpcError>,
    },
    Details {
        room_id: OwnedRoomId,
        items: Vec<TimelineItemView>,
    },
}

async fn run_job(session: &SignedIn, user: &UserId, job: Job) -> Done {
    match job {
        Job::Document { epoch } => Done::Document {
            epoch,
            result: session.thread_sidebar().await,
        },
        Job::Mentions { cutoff } => Done::Mentions(
            session
                .inbox_notifications(
                    InboxFilter::Mentions,
                    true,
                    MENTION_LIMIT,
                    None,
                    InboxScope {
                        room_id: None,
                        query: None,
                    },
                )
                .await
                .map(|(items, _)| mention_rows(&items, cutoff)),
        ),
        Job::Load {
            room_id,
            include_active,
            started,
            gap_check,
            verdicts,
        } => {
            let result = if include_active {
                discover(
                    session,
                    &room_id,
                    user,
                    started.saturating_sub(ACTIVITY_WINDOW_MS),
                    &verdicts,
                )
                .await
                .map(Some)
            } else {
                Ok(None)
            };
            Done::Load {
                room_id,
                started,
                gap_check,
                result,
            }
        }
        Job::Details { room_id, ids } => {
            let mut items = Vec::new();
            for batch in ids.chunks(DETAIL_BATCH) {
                match session.event_items(&room_id, batch).await {
                    Ok(loaded) => items.extend(loaded),
                    Err(error) => {
                        tracing::debug!(?error, "pinned thread details unavailable");
                        break;
                    }
                }
            }
            Done::Details { room_id, items }
        }
    }
}

struct Detail {
    root: TimelineItemView,
    timestamp: u64,
    generation: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Shown {
    timestamp: u64,
    active: bool,
    mention: Option<Mention>,
    generation: u64,
}

#[expect(
    clippy::struct_excessive_bools,
    reason = "independent flags of one room's search"
)]
struct RoomState {
    requested: bool,
    include_active: bool,
    stale: bool,
    loading: bool,
    loaded_at: Option<Instant>,
    gap: GapBackoff,
    gap_check: bool,
    gap_at: Option<Instant>,
    checked: HashSet<OwnedEventId>,
    checked_own: HashSet<OwnedEventId>,
    participated: HashMap<OwnedEventId, u64>,
    mentioned: HashMap<OwnedEventId, Mention>,
    details: HashMap<OwnedEventId, Detail>,
    verdicts: Verdicts,
    details_loading: bool,
    details_again: bool,
    shown: HashMap<OwnedEventId, Shown>,
}

impl RoomState {
    fn new() -> Self {
        Self {
            requested: false,
            include_active: false,
            stale: false,
            loading: false,
            loaded_at: None,
            gap: GapBackoff::new(),
            gap_check: false,
            gap_at: None,
            checked: HashSet::new(),
            checked_own: HashSet::new(),
            participated: HashMap::new(),
            mentioned: HashMap::new(),
            details: HashMap::new(),
            verdicts: HashMap::new(),
            details_loading: false,
            details_again: false,
            shown: HashMap::new(),
        }
    }
}

/// What the view knows, with no I/O: signals and finished jobs go in, jobs to start and
/// changes to push come out.
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent flags of the jobs in flight"
)]
struct Sidebar {
    user: OwnedUserId,
    rooms: HashMap<OwnedRoomId, RoomState>,
    document: ThreadSidebarView,
    shown_document: ThreadSidebarView,
    document_failed: bool,
    document_loading: bool,
    document_again: bool,
    document_dirty: bool,
    document_reload: Deadline,
    writes: usize,
    write_epoch: u64,
    confirmed: Option<ThreadSidebarView>,
    write_failed: bool,
    queue: Vec<OwnedRoomId>,
    running: usize,
    mentions_started: bool,
    mentions_loading: bool,
    mentions_again: bool,
    mentions_reload: Deadline,
    generation: u64,
    stale_all: bool,
    stale_rooms: Vec<OwnedRoomId>,
    dirty: HashSet<OwnedRoomId>,
    jobs: Vec<Job>,
}

impl Sidebar {
    fn new(user: OwnedUserId, document: ThreadSidebarView, failed: bool) -> Self {
        Self {
            user,
            rooms: HashMap::new(),
            shown_document: document.clone(),
            document,
            document_failed: failed,
            document_loading: false,
            document_again: false,
            document_dirty: false,
            document_reload: Deadline::default(),
            writes: 0,
            write_epoch: 0,
            confirmed: None,
            write_failed: false,
            queue: Vec::new(),
            running: 0,
            mentions_started: false,
            mentions_loading: false,
            mentions_again: false,
            mentions_reload: Deadline::default(),
            generation: 0,
            stale_all: false,
            stale_rooms: Vec::new(),
            dirty: HashSet::new(),
            jobs: Vec::new(),
        }
    }

    fn signal(&mut self, subscription: SubscriptionId, signal: ThreadSidebarSignal, now: Instant) {
        match signal {
            ThreadSidebarSignal::Document => {
                if self.writes > 0 {
                    self.document_dirty = true;
                } else {
                    self.document_reload.request(RELOAD_DELAY);
                }
            }
            ThreadSidebarSignal::Reply {
                room_id,
                root_id,
                sender,
                timestamp,
            } => self.reply(&room_id, root_id, &sender, timestamp, now),
            ThreadSidebarSignal::Gap {
                room_id: Some(room_id),
            } => self.note_gap(&room_id, now),
            ThreadSidebarSignal::Gap { room_id: None } => self.mark_stale(),
            ThreadSidebarSignal::Inbox => {
                if self.mentions_started {
                    self.mentions_reload.request(RELOAD_DELAY);
                }
            }
            ThreadSidebarSignal::Write {
                room_id,
                event_id,
                pin,
                enabled,
            } => {
                self.writes += 1;
                self.write_epoch += 1;
                apply_thread_sidebar_flag(&mut self.document, room_id, event_id, pin, enabled);
                self.document_changed();
            }
            ThreadSidebarSignal::Written { result } => self.written(result),
            ThreadSidebarSignal::Discover {
                subscription: id,
                room_ids,
                include_active,
            } if id == subscription => self.discover(room_ids, include_active),
            ThreadSidebarSignal::Discover { .. } => {}
        }
        self.pump();
    }

    fn lagged(&mut self) {
        self.mark_stale();
        self.document_reload.request(RELOAD_DELAY);
        if self.mentions_started {
            self.mentions_reload.request(RELOAD_DELAY);
        }
    }

    fn sync_running(&mut self) {
        if self.document_failed {
            self.document_reload.request(RELOAD_DELAY);
        }
    }

    fn room(&mut self, room_id: &OwnedRoomId) -> &mut RoomState {
        self.rooms
            .entry(room_id.clone())
            .or_insert_with(RoomState::new)
    }

    fn discover(&mut self, room_ids: Vec<OwnedRoomId>, include_active: bool) {
        for room_id in room_ids {
            let state = self.room(&room_id);
            if state.requested && state.include_active == include_active && !state.stale {
                continue;
            }
            state.requested = true;
            state.include_active = include_active;
            state.stale = false;
            self.enqueue(room_id);
        }
        if include_active && !self.mentions_started {
            self.mentions_started = true;
            self.mentions_reload.set(Duration::ZERO);
        }
    }

    fn enqueue(&mut self, room_id: OwnedRoomId) {
        if !self.queue.contains(&room_id) {
            self.queue.push(room_id);
        }
    }

    fn reply(
        &mut self,
        room_id: &OwnedRoomId,
        thread: OwnedEventId,
        sender: &UserId,
        timestamp: u64,
        now: Instant,
    ) {
        let own = sender == self.user;
        let Some(state) = self.rooms.get_mut(room_id) else {
            return;
        };
        if !state.requested
            || !state.include_active
            || timestamp <= now_ms().saturating_sub(ACTIVITY_WINDOW_MS)
        {
            return;
        }
        let known = state.participated.get(&thread).copied();
        if known.is_some() || own {
            state
                .participated
                .insert(thread.clone(), timestamp.max(known.unwrap_or(0)));
            self.dirty.insert(room_id.clone());
        }
        let checked = if own {
            &mut state.checked_own
        } else {
            &mut state.checked
        };
        if known.is_some() || !checked.insert(thread) {
            return;
        }
        if own {
            self.enqueue(room_id.clone());
        } else {
            self.note_gap(room_id, now);
        }
    }

    /// Replies seen through sync may belong to threads that started in a hole of the
    /// timeline, so the room is searched again, later each time nothing new turns up.
    fn note_gap(&mut self, room_id: &OwnedRoomId, now: Instant) {
        let Some(state) = self.rooms.get_mut(room_id) else {
            return;
        };
        if !state.requested || !state.include_active || state.gap_at.is_some() {
            return;
        }
        self.recheck(room_id, now);
    }

    fn recheck(&mut self, room_id: &OwnedRoomId, now: Instant) {
        let Some(state) = self.rooms.get_mut(room_id) else {
            return;
        };
        state.gap_at = None;
        let wait = state.loaded_at.map_or(Duration::ZERO, |loaded| {
            (loaded + state.gap.wait).saturating_duration_since(now)
        });
        if wait.is_zero() {
            state.gap_check = true;
            self.enqueue(room_id.clone());
        } else {
            state.gap_at = Some(now + wait);
        }
    }

    fn mark_stale(&mut self) {
        for state in self.rooms.values_mut() {
            state.stale = true;
            state.checked.clear();
            state.checked_own.clear();
        }
        self.stale_all = true;
    }

    fn document_changed(&mut self) {
        self.dirty.extend(self.rooms.keys().cloned());
        let rooms: Vec<OwnedRoomId> = self
            .rooms
            .iter()
            .filter(|(_, state)| state.requested)
            .map(|(room_id, _)| room_id.clone())
            .collect();
        for room_id in rooms {
            self.schedule_details(&room_id);
        }
    }

    fn written(&mut self, result: Option<ThreadSidebarView>) {
        self.writes = self.writes.saturating_sub(1);
        match result {
            Some(document) => self.confirmed = Some(document),
            None => self.write_failed = true,
        }
        if self.writes > 0 {
            return;
        }
        let confirmed = self.confirmed.take();
        let dirty = std::mem::take(&mut self.document_dirty);
        if std::mem::take(&mut self.write_failed) || dirty {
            self.document_reload.set(Duration::ZERO);
        } else if let Some(document) = confirmed {
            self.document = document;
            self.document_changed();
        }
    }

    fn pump(&mut self) {
        let mut index = 0;
        while self.running < MAX_REQUESTS && index < self.queue.len() {
            let Some(room_id) = self.queue.get(index).cloned() else {
                break;
            };
            let Some(state) = self.rooms.get_mut(&room_id) else {
                self.queue.remove(index);
                continue;
            };
            if state.loading {
                index += 1;
                continue;
            }
            self.queue.remove(index);
            state.loading = true;
            self.running += 1;
            let started = now_ms();
            if state.include_active {
                state.loaded_at = Some(Instant::now());
            }
            self.jobs.push(Job::Load {
                room_id,
                include_active: state.include_active,
                started,
                gap_check: std::mem::take(&mut state.gap_check),
                verdicts: state.verdicts.clone(),
            });
        }
    }

    fn schedule_details(&mut self, room_id: &OwnedRoomId) {
        let pins = self
            .document
            .pins
            .iter()
            .filter(|pin| pin.room_id == *room_id)
            .map(|pin| pin.event_id.clone());
        let Some(state) = self.rooms.get_mut(room_id) else {
            return;
        };
        if !state.requested {
            return;
        }
        if state.details_loading {
            state.details_again = true;
            return;
        }
        let mut ids: Vec<OwnedEventId> = pins
            .chain(state.mentioned.keys().cloned())
            .filter(|id| !state.details.contains_key(id))
            .collect();
        ids.sort();
        ids.dedup();
        if ids.is_empty() {
            return;
        }
        state.details_loading = true;
        self.jobs.push(Job::Details {
            room_id: room_id.clone(),
            ids,
        });
    }

    fn is_listed(&self, room_id: &OwnedRoomId, state: &RoomState, id: &OwnedEventId) -> bool {
        state.participated.contains_key(id)
            || state.mentioned.contains_key(id)
            || self
                .document
                .pins
                .iter()
                .any(|pin| pin.room_id == *room_id && pin.event_id == *id)
    }

    fn remember(&mut self, room_id: &OwnedRoomId, root: TimelineItemView) {
        let Some(id) = root.event_id.clone() else {
            return;
        };
        let Some(state) = self.rooms.get(room_id) else {
            return;
        };
        if !self.is_listed(room_id, state, &id) {
            return;
        }
        self.generation += 1;
        let generation = self.generation;
        let Some(state) = self.rooms.get_mut(room_id) else {
            return;
        };
        let timestamp = state
            .details
            .get(&id)
            .map_or(0, |previous| previous.timestamp)
            .max(activity(&root));
        state.details.insert(
            id,
            Detail {
                root,
                timestamp,
                generation,
            },
        );
        self.dirty.insert(room_id.clone());
    }

    fn done(&mut self, done: Done, now: Instant) {
        match done {
            Done::Document { epoch, result } => {
                self.document_loading = false;
                match result {
                    Ok(document) => {
                        self.document_failed = false;
                        if self.writes == 0 && epoch == self.write_epoch {
                            self.document = document;
                            self.document_changed();
                        }
                    }
                    Err(error) => {
                        self.document_failed = true;
                        tracing::debug!(?error, "thread sidebar document unavailable");
                    }
                }
                if std::mem::take(&mut self.document_again) {
                    self.document_reload.request(Duration::ZERO);
                }
            }
            Done::Mentions(result) => {
                self.mentions_loading = false;
                match result {
                    Ok(rows) => self.apply_mentions(rows),
                    Err(error) => tracing::debug!(?error, "thread mentions unavailable"),
                }
                if std::mem::take(&mut self.mentions_again) {
                    self.mentions_reload.request(Duration::ZERO);
                }
            }
            Done::Load {
                room_id,
                started,
                gap_check,
                result,
            } => self.loaded(&room_id, started, gap_check, result, now),
            Done::Details { room_id, items } => {
                for item in items {
                    self.remember(&room_id, item);
                }
                let again = self.rooms.get_mut(&room_id).is_some_and(|state| {
                    state.details_loading = false;
                    std::mem::take(&mut state.details_again)
                });
                if again {
                    self.schedule_details(&room_id);
                }
            }
        }
        self.pump();
    }

    fn apply_mentions(&mut self, rows: Mentions) {
        for (room_id, state) in &mut self.rooms {
            if !state.mentioned.is_empty() {
                state.mentioned.clear();
                self.dirty.insert(room_id.clone());
            }
        }
        for (room_id, threads) in rows {
            self.room(&room_id).mentioned = threads;
            self.dirty.insert(room_id.clone());
            self.schedule_details(&room_id);
        }
    }

    fn loaded(
        &mut self,
        room_id: &OwnedRoomId,
        started: u64,
        gap_check: bool,
        result: Result<Option<Discovered>, RpcError>,
        now: Instant,
    ) {
        self.running = self.running.saturating_sub(1);
        let Some(state) = self.rooms.get_mut(room_id) else {
            return;
        };
        state.loading = false;
        let mut roots = Vec::new();
        match result {
            Ok(None) => {}
            Ok(Some(found)) => {
                let mut entries = found.listed;
                for (id, timestamp) in &state.participated {
                    if *timestamp >= started
                        && *timestamp > entries.get(id).copied().unwrap_or_default()
                    {
                        entries.insert(id.clone(), *timestamp);
                    }
                }
                if gap_check {
                    let discovered = entries.iter().any(|(id, timestamp)| {
                        state
                            .participated
                            .get(id)
                            .is_none_or(|known| known < timestamp)
                    });
                    if discovered {
                        state.gap.found();
                    } else {
                        state.gap.missed();
                    }
                }
                state.participated = entries;
                state.verdicts.extend(found.verdicts);
                roots = found.roots;
            }
            Err(error) => {
                tracing::debug!(?error, "thread sidebar activity unavailable");
                state.stale = true;
                if gap_check {
                    state.gap.missed();
                }
                if !self.stale_all {
                    self.stale_rooms.push(room_id.clone());
                }
                self.note_gap(room_id, now);
            }
        }
        for root in roots {
            self.remember(room_id, root);
        }
        self.dirty.insert(room_id.clone());
        self.schedule_details(room_id);
    }

    fn on_due(&mut self, now: Instant) {
        if self.document_reload.remaining() == Some(Duration::ZERO) {
            self.document_reload.clear();
            if self.document_loading {
                self.document_again = true;
            } else {
                self.document_loading = true;
                self.jobs.push(Job::Document {
                    epoch: self.write_epoch,
                });
            }
        }
        if self.mentions_reload.remaining() == Some(Duration::ZERO) {
            self.mentions_reload.clear();
            if self.mentions_loading {
                self.mentions_again = true;
            } else {
                self.mentions_loading = true;
                self.jobs.push(Job::Mentions {
                    cutoff: now_ms().saturating_sub(ACTIVITY_WINDOW_MS),
                });
            }
        }
        let due: Vec<OwnedRoomId> = self
            .rooms
            .iter()
            .filter(|(_, state)| state.gap_at.is_some_and(|at| at <= now))
            .map(|(room_id, _)| room_id.clone())
            .collect();
        for room_id in due {
            self.recheck(&room_id, now);
        }
        self.pump();
    }

    /// `None` while nothing is waiting on the clock.
    fn next_wait(&self, now: Instant) -> Option<Duration> {
        [
            self.document_reload.remaining(),
            self.mentions_reload.remaining(),
        ]
        .into_iter()
        .chain(
            self.rooms
                .values()
                .filter_map(|state| state.gap_at)
                .map(|at| Some(at.saturating_duration_since(now))),
        )
        .flatten()
        .min()
    }

    fn take_jobs(&mut self) -> Vec<Job> {
        std::mem::take(&mut self.jobs)
    }

    fn project(&self, room_id: &OwnedRoomId, state: &RoomState) -> HashMap<OwnedEventId, Shown> {
        let dismissed = |id: &OwnedEventId| {
            self.document
                .dismissed
                .iter()
                .any(|entry| entry.room_id == *room_id && entry.event_id == *id)
        };
        let generation = |id: &OwnedEventId| state.details.get(id).map_or(0, |d| d.generation);
        let mut shown = HashMap::new();
        for id in state.participated.keys().chain(state.mentioned.keys()) {
            if shown.contains_key(id) || dismissed(id) {
                continue;
            }
            let mention = state.mentioned.get(id).copied();
            let timestamp = state
                .participated
                .get(id)
                .copied()
                .unwrap_or_default()
                .max(mention.map_or(0, |mention| mention.timestamp));
            shown.insert(
                id.clone(),
                Shown {
                    timestamp,
                    active: true,
                    mention,
                    generation: generation(id),
                },
            );
        }
        for pin in &self.document.pins {
            if pin.room_id == *room_id
                && !shown.contains_key(&pin.event_id)
                && state.details.contains_key(&pin.event_id)
            {
                shown.insert(
                    pin.event_id.clone(),
                    Shown {
                        timestamp: 0,
                        active: false,
                        mention: None,
                        generation: generation(&pin.event_id),
                    },
                );
            }
        }
        shown
    }

    fn flush(&mut self) -> Vec<ThreadSidebarChange> {
        let mut changes = Vec::new();
        if self.document != self.shown_document {
            self.shown_document = self.document.clone();
            changes.push(ThreadSidebarChange::Document {
                pins: self.document.pins.clone(),
                dismissed: self.document.dismissed.clone(),
            });
        }
        if std::mem::take(&mut self.stale_all) {
            self.stale_rooms.clear();
            changes.push(ThreadSidebarChange::Stale { room_ids: None });
        } else if !self.stale_rooms.is_empty() {
            changes.push(ThreadSidebarChange::Stale {
                room_ids: Some(std::mem::take(&mut self.stale_rooms)),
            });
        }
        for room_id in std::mem::take(&mut self.dirty) {
            let Some(state) = self.rooms.get(&room_id) else {
                continue;
            };
            let next = self.project(&room_id, state);
            for (id, shown) in &next {
                let previous = state.shown.get(id);
                if previous == Some(shown) {
                    continue;
                }
                let root = (shown.generation != 0
                    && previous.is_none_or(|previous| previous.generation != shown.generation))
                .then(|| {
                    state
                        .details
                        .get(id)
                        .map(|detail| Box::new(detail.root.clone()))
                })
                .flatten();
                changes.push(ThreadSidebarChange::Thread {
                    room_id: room_id.clone(),
                    root_id: id.clone(),
                    timestamp: shown.timestamp,
                    active: shown.active,
                    mention: shown.mention.map(|mention| ThreadMentionView {
                        timestamp: mention.timestamp,
                        unread: mention.unread,
                    }),
                    root,
                });
            }
            for id in state.shown.keys().filter(|id| !next.contains_key(*id)) {
                changes.push(ThreadSidebarChange::Removed {
                    room_id: room_id.clone(),
                    root_id: id.clone(),
                });
            }
            if let Some(state) = self.rooms.get_mut(&room_id) {
                state.shown = next;
            }
        }
        changes
    }
}

async fn run(
    session: &SignedIn,
    subscription: SubscriptionId,
    user: OwnedUserId,
    mut signals: broadcast::Receiver<ThreadSidebarSignal>,
    document: ThreadSidebarView,
    failed: bool,
) {
    let mut sync = session.sync_service().state();
    let mut sidebar = Sidebar::new(user.clone(), document, failed);
    let mut jobs = FuturesUnordered::new();

    loop {
        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(signal) => sidebar.signal(subscription, signal, Instant::now()),
                Err(RecvError::Lagged(_)) => sidebar.lagged(),
                Err(RecvError::Closed) => return,
            },
            state = sync.next() => match state {
                Some(SyncState::Offline | SyncState::Error(_)) => sidebar.mark_stale(),
                Some(SyncState::Running) => sidebar.sync_running(),
                Some(_) => {}
                None => return,
            },
            Some(done) = jobs.next(), if !jobs.is_empty() => sidebar.done(done, Instant::now()),
            () = crate::subscriptions::due(sidebar.next_wait(Instant::now())) => {
                sidebar.on_due(Instant::now());
            }
        }
        for job in sidebar.take_jobs() {
            jobs.push(run_job(session, &user, job));
        }
        let changes = sidebar.flush();
        if !changes.is_empty() {
            session.emit_if_current(CoreEvent::ThreadSidebarViewDiff {
                subscription,
                changes,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{event_id, room_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use serde_json::{Value, json};
    use tokio::sync::mpsc::UnboundedReceiver;
    use wiremock::matchers::{method, path, path_regex, query_param};
    use wiremock::{Mock, Request, Respond, ResponseTemplate};

    use super::*;
    use crate::Core;
    use crate::api::SessionHandler;
    use crate::api::timeline::UnsubscribeParams;
    use crate::protocol::{MentionView, ThreadRefView, TimelineItemContentView};

    const ROOM: &str = "!room:example.org";
    const ME: &str = "@me:example.org";
    const BOB: &str = "@bob:example.org";

    fn room(name: &str) -> OwnedRoomId {
        OwnedRoomId::try_from(format!("!{name}:example.org")).unwrap()
    }

    fn event(name: &str) -> OwnedEventId {
        OwnedEventId::try_from(format!("${name}")).unwrap()
    }

    fn thread_ref(room_name: &str, name: &str) -> ThreadRefView {
        ThreadRefView {
            room_id: room(room_name),
            event_id: event(name),
        }
    }

    fn root(
        name: &str,
        timestamp: u64,
        summary: impl Into<Option<ThreadSummaryView>>,
    ) -> TimelineItemView {
        let content = TimelineItemContentView::Message {
            body: name.to_owned(),
            html: name.to_owned(),
            msgtype: crate::protocol::MessageKind::Text,
            edited: false,
            jumbo: None,
        };
        TimelineItemView {
            id: name.to_owned(),
            row: content.row_kind(),
            forwardable: content.forwardable(),
            redactable: content.redactable(),
            visibility: content.visibility(),
            event_id: Some(event(name)),
            transaction_id: None,
            send_state: None,
            sender: OwnedUserId::try_from(BOB).ok(),
            sender_name: None,
            sender_avatar: None,
            timestamp,
            content,
            in_reply_to: None,
            thread_root: None,
            thread_summary: summary.into(),
            reactions: Vec::new(),
            is_own: false,
            read_by: Vec::new(),
            read_timestamps: BTreeMap::new(),
            per_message_profile: None,
            bundled_link_previews: Vec::new(),
            link_previews_removed: None,
            mention: MentionView::None,
            forwarded: None,
            forum_title: None,
            shield: None,
            shared_by: None,
            redacted_on_ban: None,
        }
    }

    fn summary(replies: u32, latest: u64, sender: &str, participated: bool) -> ThreadSummaryView {
        ThreadSummaryView {
            num_replies: replies,
            latest_event_id: Some("$latest".to_owned()),
            latest_timestamp: Some(latest),
            latest_sender: Some(sender.to_owned()),
            current_user_participated: Some(participated),
            latest_body: None,
            latest_fallback: None,
            latest_emotes: Vec::new(),
        }
    }

    fn inbox_item(room_name: &str, thread: Option<&str>, ts: u64, read: bool) -> InboxItemView {
        InboxItemView {
            room_id: room(room_name).to_string(),
            event_id: "$mention".to_owned(),
            ts,
            sender: BOB.to_owned(),
            sender_name: None,
            body: None,
            emotes: Vec::new(),
            highlight: true,
            is_direct: false,
            encrypted: false,
            read,
            thread_root: thread.map(|name| format!("${name}")),
            reply: false,
        }
    }

    const CUTOFF: u64 = 1_000;

    fn me() -> OwnedUserId {
        OwnedUserId::try_from(ME).unwrap()
    }

    #[test]
    fn a_root_of_the_account_or_one_it_replied_last_in_is_listed() {
        let own = TimelineItemView {
            is_own: true,
            ..root("own", 5_000, summary(2, 5_000, BOB, false))
        };
        let last = root("last", 5_000, summary(3, 5_000, ME, true));

        assert_eq!(standing(&own, &me(), CUTOFF), Standing::Listed);
        assert_eq!(standing(&last, &me(), CUTOFF), Standing::Listed);
    }

    #[test]
    fn a_thread_the_server_calls_participated_is_checked_unless_it_has_one_reply() {
        let many = root("many", 5_000, summary(2, 5_000, BOB, true));
        let one = root("one", 5_000, summary(1, 5_000, BOB, true));

        assert_eq!(
            standing(&many, &me(), CUTOFF),
            Standing::Candidate {
                revision: "2:$latest".to_owned()
            }
        );
        assert_eq!(standing(&one, &me(), CUTOFF), Standing::Skipped);
    }

    #[test]
    fn old_empty_and_foreign_threads_are_skipped() {
        let old = root("old", 500, summary(2, 500, ME, true));
        let empty = root("empty", 5_000, summary(0, 5_000, ME, true));
        let foreign = root("foreign", 5_000, summary(2, 5_000, BOB, false));
        let bare = root("bare", 5_000, None);

        for item in [old, empty, foreign, bare] {
            assert_eq!(standing(&item, &me(), CUTOFF), Standing::Skipped);
        }
    }

    #[test]
    fn a_participant_is_found_among_the_replies_or_when_there_are_none() {
        let reply = |sender: &str| crate::protocol::ThreadReplyView {
            event_id: "$r".to_owned(),
            sender: sender.to_owned(),
            timestamp: 1,
        };

        assert!(is_participant(&[], &me()));
        assert!(is_participant(&[reply(BOB), reply(ME)], &me()));
        assert!(!is_participant(&[reply(BOB)], &me()));
    }

    #[test]
    fn paging_stops_at_old_activity_and_at_a_repeated_cursor() {
        let recent = vec![root("a", 9_000, summary(2, 9_000, ME, true))];
        let old = vec![root("b", 500, summary(2, 500, ME, true))];
        let next = Some("t2".to_owned());

        assert_eq!(
            next_page(&recent, next.clone(), None, CUTOFF),
            Some("t2".to_owned())
        );
        assert_eq!(next_page(&old, next.clone(), None, CUTOFF), None);
        assert_eq!(next_page(&recent, None, None, CUTOFF), None);
        assert_eq!(
            next_page(&recent, next.clone(), next.as_ref(), CUTOFF),
            None
        );
    }

    #[test]
    fn the_gap_wait_doubles_up_to_an_hour_and_resets_when_something_turns_up() {
        let mut backoff = GapBackoff::new();
        assert_eq!(backoff.wait, Duration::from_secs(300));

        let mut waits = Vec::new();
        for _ in 0..6 {
            backoff.missed();
            waits.push(backoff.wait.as_secs());
        }
        assert_eq!(waits, [600, 1200, 2400, 3600, 3600, 3600]);

        backoff.found();
        assert_eq!(backoff.wait, GAP_RECHECK);
    }

    #[test]
    fn mentions_keep_thread_ones_inside_the_window_and_merge_per_thread() {
        let items = [
            inbox_item("a", Some("t"), 5_000, true),
            inbox_item("a", Some("t"), 7_000, false),
            inbox_item("a", Some("t"), 6_000, true),
            inbox_item("a", Some("old"), 500, false),
            inbox_item("a", None, 9_000, false),
            inbox_item("b", Some("u"), 8_000, true),
        ];

        let rows = mention_rows(&items, CUTOFF);

        assert_eq!(rows.len(), 2);
        assert_eq!(
            rows[&room("a")],
            HashMap::from([(
                event("t"),
                Mention {
                    timestamp: 7_000,
                    unread: true
                }
            )])
        );
        assert_eq!(
            rows[&room("b")][&event("u")],
            Mention {
                timestamp: 8_000,
                unread: false
            }
        );
    }

    fn sidebar() -> Sidebar {
        Sidebar::new(me(), ThreadSidebarView::default(), false)
    }

    const SUBSCRIPTION: SubscriptionId = SubscriptionId(1);

    fn discover_rooms(sidebar: &mut Sidebar, names: &[&str], include_active: bool) {
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Discover {
                subscription: SUBSCRIPTION,
                room_ids: names.iter().map(|name| room(name)).collect(),
                include_active,
            },
            Instant::now(),
        );
    }

    fn loads(jobs: &[Job]) -> Vec<String> {
        jobs.iter()
            .filter_map(|job| match job {
                Job::Load { room_id, .. } => Some(
                    room_id
                        .as_str()
                        .trim_start_matches('!')
                        .split(':')
                        .next()
                        .unwrap_or_default()
                        .to_owned(),
                ),
                _ => None,
            })
            .collect()
    }

    fn finish_load(sidebar: &mut Sidebar, name: &str, found: Option<Discovered>, now: Instant) {
        sidebar.done(
            Done::Load {
                room_id: room(name),
                started: now_ms(),
                gap_check: false,
                result: Ok(found),
            },
            now,
        );
    }

    #[test]
    fn no_more_than_three_rooms_are_searched_at_once() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a", "b", "c", "d", "e"], true);

        assert_eq!(loads(&sidebar.take_jobs()), ["a", "b", "c"]);

        finish_load(
            &mut sidebar,
            "b",
            Some(Discovered::default()),
            Instant::now(),
        );

        assert_eq!(loads(&sidebar.take_jobs()), ["d"]);
    }

    #[test]
    fn a_room_searched_with_the_same_setting_is_not_searched_again() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.take_jobs();
        finish_load(
            &mut sidebar,
            "a",
            Some(Discovered::default()),
            Instant::now(),
        );

        discover_rooms(&mut sidebar, &["a"], true);
        assert_eq!(loads(&sidebar.take_jobs()), Vec::<String>::new());

        discover_rooms(&mut sidebar, &["a"], false);
        assert_eq!(loads(&sidebar.take_jobs()), ["a"]);
    }

    #[test]
    fn a_stale_room_is_searched_again_when_asked() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.take_jobs();
        finish_load(
            &mut sidebar,
            "a",
            Some(Discovered::default()),
            Instant::now(),
        );

        sidebar.mark_stale();
        assert_eq!(
            sidebar.flush().len(),
            1,
            "the frontend is told which rooms went stale"
        );
        discover_rooms(&mut sidebar, &["a"], true);

        assert_eq!(loads(&sidebar.take_jobs()), ["a"]);
    }

    #[test]
    fn a_failed_search_marks_the_room_stale_and_tells_the_frontend() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.take_jobs();

        sidebar.done(
            Done::Load {
                room_id: room("a"),
                started: now_ms(),
                gap_check: false,
                result: Err(RpcCode::NotLoggedIn.into()),
            },
            Instant::now(),
        );

        let changes = sidebar.flush();
        assert!(matches!(
            changes.as_slice(),
            [ThreadSidebarChange::Stale { room_ids: Some(rooms) }] if *rooms == [room("a")]
        ));
        assert!(sidebar.rooms[&room("a")].stale);
    }

    #[test]
    fn nothing_is_searched_without_the_setting_but_pins_are_still_resolved() {
        let mut sidebar = Sidebar::new(
            me(),
            ThreadSidebarView {
                pins: vec![thread_ref("a", "pinned")],
                dismissed: Vec::new(),
            },
            false,
        );
        discover_rooms(&mut sidebar, &["a"], false);
        let jobs = sidebar.take_jobs();

        assert!(matches!(
            jobs.as_slice(),
            [Job::Load {
                include_active: false,
                ..
            }]
        ));
        assert!(!sidebar.mentions_started);

        finish_load(&mut sidebar, "a", None, Instant::now());
        let jobs = sidebar.take_jobs();

        assert!(matches!(
            jobs.as_slice(),
            [Job::Details { ids, .. }] if *ids == [event("pinned")]
        ));
    }

    fn with_found(
        room_name: &str,
        listed: &[(&str, u64)],
        roots: Vec<TimelineItemView>,
    ) -> Discovered {
        let _ = room_name;
        Discovered {
            listed: listed
                .iter()
                .map(|(name, timestamp)| (event(name), *timestamp))
                .collect(),
            roots,
            verdicts: HashMap::new(),
        }
    }

    fn thread_changes(changes: &[ThreadSidebarChange]) -> Vec<(String, u64, bool, bool)> {
        changes
            .iter()
            .filter_map(|change| match change {
                ThreadSidebarChange::Thread {
                    root_id,
                    timestamp,
                    active,
                    root,
                    ..
                } => Some((root_id.to_string(), *timestamp, *active, root.is_some())),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_found_thread_is_pushed_with_its_root_once_and_removed_when_it_goes() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.take_jobs();
        let now = now_ms() - 10_000;

        finish_load(
            &mut sidebar,
            "a",
            Some(with_found("a", &[("t", now)], vec![root("t", now, None)])),
            Instant::now(),
        );

        assert_eq!(
            thread_changes(&sidebar.flush()),
            [("$t".to_owned(), now, true, true)]
        );

        finish_load(
            &mut sidebar,
            "a",
            Some(with_found("a", &[("t", now + 1)], Vec::new())),
            Instant::now(),
        );
        assert_eq!(
            thread_changes(&sidebar.flush()),
            [("$t".to_owned(), now + 1, true, false)]
        );

        finish_load(
            &mut sidebar,
            "a",
            Some(Discovered::default()),
            Instant::now(),
        );
        assert!(matches!(
            sidebar.flush().as_slice(),
            [ThreadSidebarChange::Removed { .. }]
        ));
    }

    #[test]
    fn a_dismissed_thread_is_not_listed_and_a_pinned_one_keeps_its_root() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.take_jobs();
        let now = now_ms();
        finish_load(
            &mut sidebar,
            "a",
            Some(with_found(
                "a",
                &[("t", now), ("u", now)],
                vec![root("t", now, None), root("u", now, None)],
            )),
            Instant::now(),
        );
        sidebar.flush();

        for (event_id, pin) in [("t", false), ("u", true)] {
            sidebar.signal(
                SUBSCRIPTION,
                ThreadSidebarSignal::Write {
                    room_id: room("a"),
                    event_id: event(event_id),
                    pin,
                    enabled: true,
                },
                Instant::now(),
            );
        }
        let changes = sidebar.flush();

        assert!(matches!(
            changes.first(),
            Some(ThreadSidebarChange::Document { pins, dismissed })
                if *pins == [thread_ref("a", "u")] && *dismissed == [thread_ref("a", "t")]
        ));
        assert!(changes.iter().any(|change| matches!(
            change,
            ThreadSidebarChange::Removed { root_id, .. } if *root_id == event("t")
        )));
        assert!(
            sidebar.rooms[&room("a")].details.contains_key(&event("u")),
            "the pinned thread keeps its root"
        );
    }

    #[test]
    fn a_pinned_thread_outside_the_lists_gets_its_root_from_the_event() {
        let mut sidebar = Sidebar::new(
            me(),
            ThreadSidebarView {
                pins: vec![thread_ref("a", "p")],
                dismissed: Vec::new(),
            },
            false,
        );
        discover_rooms(&mut sidebar, &["a"], false);
        sidebar.take_jobs();
        finish_load(&mut sidebar, "a", None, Instant::now());
        sidebar.take_jobs();

        sidebar.done(
            Done::Details {
                room_id: room("a"),
                items: vec![root("p", 5_000, None)],
            },
            Instant::now(),
        );

        assert_eq!(
            thread_changes(&sidebar.flush()),
            [("$p".to_owned(), 0, false, true)]
        );
    }

    #[test]
    fn a_write_is_shown_at_once_and_settles_on_what_the_write_left() {
        let mut sidebar = sidebar();
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Write {
                room_id: room("a"),
                event_id: event("t"),
                pin: true,
                enabled: true,
            },
            Instant::now(),
        );

        assert!(matches!(
            sidebar.flush().as_slice(),
            [ThreadSidebarChange::Document { pins, .. }] if *pins == [thread_ref("a", "t")]
        ));

        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Written {
                result: Some(ThreadSidebarView {
                    pins: vec![thread_ref("a", "t")],
                    dismissed: Vec::new(),
                }),
            },
            Instant::now(),
        );

        assert!(sidebar.flush().is_empty());
        assert!(sidebar.document_reload.remaining().is_none());
    }

    #[test]
    fn a_failed_write_is_taken_back_by_reading_the_document() {
        let mut sidebar = sidebar();
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Write {
                room_id: room("a"),
                event_id: event("t"),
                pin: true,
                enabled: true,
            },
            Instant::now(),
        );
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Written { result: None },
            Instant::now(),
        );

        assert_eq!(sidebar.document_reload.remaining(), Some(Duration::ZERO));
        sidebar.on_due(Instant::now());
        let jobs = sidebar.take_jobs();
        let [Job::Document { epoch }] = jobs.as_slice() else {
            panic!("expected a document read");
        };
        sidebar.done(
            Done::Document {
                epoch: *epoch,
                result: Ok(ThreadSidebarView::default()),
            },
            Instant::now(),
        );

        sidebar.flush();
        assert_eq!(sidebar.document.pins, Vec::<ThreadRefView>::new());
    }

    #[test]
    fn a_synced_change_during_a_write_is_read_once_the_writes_are_done() {
        let mut sidebar = sidebar();
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Write {
                room_id: room("a"),
                event_id: event("t"),
                pin: true,
                enabled: true,
            },
            Instant::now(),
        );
        sidebar.signal(SUBSCRIPTION, ThreadSidebarSignal::Document, Instant::now());
        assert!(sidebar.document_reload.remaining().is_none());

        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Written {
                result: Some(ThreadSidebarView::default()),
            },
            Instant::now(),
        );

        assert_eq!(sidebar.document_reload.remaining(), Some(Duration::ZERO));
    }

    #[test]
    fn a_read_that_a_later_write_overtook_is_dropped() {
        let mut sidebar = sidebar();
        sidebar.signal(SUBSCRIPTION, ThreadSidebarSignal::Document, Instant::now());
        sidebar.document_reload.set(Duration::ZERO);
        sidebar.on_due(Instant::now());
        let jobs = sidebar.take_jobs();
        let [Job::Document { epoch }] = jobs.as_slice() else {
            panic!("expected a document read");
        };
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Write {
                room_id: room("a"),
                event_id: event("t"),
                pin: true,
                enabled: true,
            },
            Instant::now(),
        );

        sidebar.done(
            Done::Document {
                epoch: *epoch,
                result: Ok(ThreadSidebarView::default()),
            },
            Instant::now(),
        );

        assert_eq!(sidebar.document.pins, [thread_ref("a", "t")]);
    }

    #[test]
    fn mentions_load_with_the_first_search_and_again_when_the_inbox_changes() {
        let mut sidebar = sidebar();
        sidebar.signal(SUBSCRIPTION, ThreadSidebarSignal::Inbox, Instant::now());
        assert!(sidebar.mentions_reload.remaining().is_none());

        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.on_due(Instant::now());
        assert!(
            sidebar
                .take_jobs()
                .iter()
                .any(|job| matches!(job, Job::Mentions { .. }))
        );

        sidebar.signal(SUBSCRIPTION, ThreadSidebarSignal::Inbox, Instant::now());
        sidebar.signal(SUBSCRIPTION, ThreadSidebarSignal::Inbox, Instant::now());
        assert!(
            sidebar
                .mentions_reload
                .remaining()
                .is_some_and(|wait| !wait.is_zero())
        );
    }

    #[test]
    fn a_mentioned_thread_is_pushed_with_its_unread_state_and_gets_its_root() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.on_due(Instant::now());
        sidebar.take_jobs();
        finish_load(
            &mut sidebar,
            "a",
            Some(Discovered::default()),
            Instant::now(),
        );
        let now = now_ms();

        sidebar.done(
            Done::Mentions(Ok(mention_rows(
                &[inbox_item("a", Some("m"), now, false)],
                CUTOFF,
            ))),
            Instant::now(),
        );

        assert!(matches!(
            sidebar.take_jobs().as_slice(),
            [Job::Details { ids, .. }] if *ids == [event("m")]
        ));
        assert!(matches!(
            sidebar.flush().as_slice(),
            [ThreadSidebarChange::Thread {
                timestamp,
                active: true,
                mention: Some(ThreadMentionView { unread: true, .. }),
                root: None,
                ..
            }] if *timestamp == now
        ));

        sidebar.done(
            Done::Details {
                room_id: room("a"),
                items: vec![root("m", now, None)],
            },
            Instant::now(),
        );
        assert_eq!(
            thread_changes(&sidebar.flush()),
            [("$m".to_owned(), now, true, true)]
        );
    }

    fn reply(sidebar: &mut Sidebar, name: &str, sender: &str, now: Instant) {
        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Reply {
                room_id: room("a"),
                root_id: event(name),
                sender: OwnedUserId::try_from(sender).unwrap(),
                timestamp: now_ms(),
            },
            now,
        );
    }

    #[test]
    fn a_synced_reply_of_the_account_lists_the_thread_and_looks_for_its_siblings_once() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.take_jobs();
        finish_load(
            &mut sidebar,
            "a",
            Some(Discovered::default()),
            Instant::now(),
        );
        sidebar.flush();

        reply(&mut sidebar, "t", ME, Instant::now());
        reply(&mut sidebar, "t", ME, Instant::now());

        let [change] = &sidebar.flush()[..] else {
            panic!("expected one thread");
        };
        assert!(
            matches!(change, ThreadSidebarChange::Thread { root_id, .. } if *root_id == event("t"))
        );
        assert_eq!(loads(&sidebar.take_jobs()).len(), 1);
    }

    #[test]
    fn a_reply_in_a_room_nobody_looks_at_is_ignored() {
        let mut sidebar = sidebar();

        reply(&mut sidebar, "t", ME, Instant::now());

        assert!(sidebar.flush().is_empty());
        assert!(sidebar.take_jobs().is_empty());
    }

    #[test]
    fn a_reply_to_an_unknown_thread_rechecks_the_room_after_the_wait_and_backs_off() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a"], true);
        sidebar.on_due(Instant::now());
        sidebar.take_jobs();
        let loaded = Instant::now();
        finish_load(&mut sidebar, "a", Some(Discovered::default()), loaded);

        reply(&mut sidebar, "t", BOB, loaded);
        assert!(sidebar.take_jobs().is_empty());
        let wait = sidebar.next_wait(loaded).expect("a recheck is due");
        assert!(wait > Duration::from_secs(290) && wait <= GAP_RECHECK);

        let due = loaded + GAP_RECHECK + Duration::from_secs(1);
        sidebar.on_due(due);
        let jobs = sidebar.take_jobs();
        assert!(matches!(
            jobs.as_slice(),
            [Job::Load {
                gap_check: true,
                ..
            }]
        ));

        sidebar.done(
            Done::Load {
                room_id: room("a"),
                started: now_ms(),
                gap_check: true,
                result: Ok(Some(Discovered::default())),
            },
            due,
        );
        assert_eq!(sidebar.rooms[&room("a")].gap.wait, GAP_RECHECK * 2);

        let found = now_ms();
        sidebar.done(
            Done::Load {
                room_id: room("a"),
                started: found,
                gap_check: true,
                result: Ok(Some(with_found("a", &[("t", found)], Vec::new()))),
            },
            due,
        );
        assert_eq!(sidebar.rooms[&room("a")].gap.wait, GAP_RECHECK);
    }

    #[test]
    fn a_gap_in_every_room_marks_them_all_stale() {
        let mut sidebar = sidebar();
        discover_rooms(&mut sidebar, &["a", "b"], true);
        sidebar.take_jobs();
        finish_load(
            &mut sidebar,
            "a",
            Some(Discovered::default()),
            Instant::now(),
        );
        finish_load(
            &mut sidebar,
            "b",
            Some(Discovered::default()),
            Instant::now(),
        );

        sidebar.signal(
            SUBSCRIPTION,
            ThreadSidebarSignal::Gap { room_id: None },
            Instant::now(),
        );

        assert!(matches!(
            sidebar.flush().as_slice(),
            [ThreadSidebarChange::Stale { room_ids: None }]
        ));
        assert!(sidebar.rooms.values().all(|state| state.stale));
    }

    struct Fixture {
        server: MatrixMockServer,
        client: matrix_sdk::Client,
        room_id: OwnedRoomId,
        session: SignedIn,
        events: UnboundedReceiver<CoreEvent>,
        _core: Arc<Core>,
    }

    async fn fixture() -> Fixture {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org").to_owned();
        let client = server.client_builder().build().await;
        let (core, events) = crate::test_support::signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_account_data();
        session.watch_thread_replies();
        session.watch_timeline_gaps();
        server.sync_joined_room(&client, &room_id).await;
        server.mock_room_state_encryption().plain().mount().await;
        Fixture {
            server,
            client,
            room_id,
            session,
            events,
            _core: core,
        }
    }

    fn user(f: &Fixture) -> String {
        f.client.user_id().unwrap().to_string()
    }

    async fn mount_document(f: &Fixture, pins: &[&str]) {
        let pins: Vec<Value> = pins
            .iter()
            .map(|name| json!({ "room_id": ROOM, "event_id": format!("${name}") }))
            .collect();
        Mock::given(method("GET"))
            .and(path_regex(
                r"/account_data/moe\.sable\.next\.thread_sidebar$",
            ))
            .respond_with(
                ResponseTemplate::new(200).set_body_json(json!({ "pins": pins, "dismissed": [] })),
            )
            .mount(f.server.server())
            .await;
    }

    async fn mount_empty_document(f: &Fixture) {
        Mock::given(method("GET"))
            .and(path_regex(
                r"/account_data/moe\.sable\.next\.thread_sidebar$",
            ))
            .respond_with(ResponseTemplate::new(404).set_body_json(
                json!({ "errcode": "M_NOT_FOUND", "error": "no such account data" }),
            ))
            .mount(f.server.server())
            .await;
    }

    async fn mount_document_write(f: &Fixture, delay: Duration, ok: bool) {
        let response = if ok {
            ResponseTemplate::new(200).set_body_json(json!({}))
        } else {
            ResponseTemplate::new(500)
                .set_body_json(json!({ "errcode": "M_UNKNOWN", "error": "down" }))
        };
        Mock::given(method("PUT"))
            .and(path_regex(
                r"/account_data/moe\.sable\.next\.thread_sidebar$",
            ))
            .respond_with(response.set_delay(delay))
            .mount(f.server.server())
            .await;
    }

    async fn next_changes(
        events: &mut UnboundedReceiver<CoreEvent>,
        subscription: SubscriptionId,
    ) -> Vec<ThreadSidebarChange> {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                match events.recv().await.expect("core events closed") {
                    CoreEvent::ThreadSidebarViewDiff {
                        subscription: id,
                        changes,
                    } if id == subscription => return changes,
                    _ => {}
                }
            }
        })
        .await
        .expect("no thread sidebar diff")
    }

    fn no_more_pushes(events: &mut UnboundedReceiver<CoreEvent>) -> bool {
        std::iter::from_fn(|| events.try_recv().ok())
            .all(|event| !matches!(event, CoreEvent::ThreadSidebarViewDiff { .. }))
    }

    async fn requests_to(f: &Fixture, fragment: &str) -> usize {
        f.server
            .server()
            .received_requests()
            .await
            .unwrap()
            .iter()
            .filter(|request| request.url.path().contains(fragment))
            .count()
    }

    #[tokio::test]
    async fn subscribing_returns_the_document_and_searches_nothing() {
        let f = fixture().await;
        mount_document(&f, &["p"]).await;

        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        assert_eq!(opened.sidebar.pins, [thread_ref("room", "p")]);
        for fragment in ["/threads", "/relations/", "/event/", "/rooms/"] {
            assert_eq!(requests_to(&f, fragment).await, 0, "{fragment}");
        }
    }

    #[tokio::test]
    async fn a_pin_is_shown_before_the_write_completes() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        mount_document_write(&f, Duration::from_millis(400), true).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        let session = f.session.clone();
        let room_id = f.room_id.clone();
        let write = tokio::spawn(async move {
            session
                .set_thread_pin(room_id, event_id!("$t").to_owned(), true)
                .await
        });

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            changes.as_slice(),
            [ThreadSidebarChange::Document { pins, .. }] if pins.len() == 1
        ));
        assert!(!write.is_finished(), "the write is still in flight");

        write.await.unwrap().unwrap();
        tokio::time::sleep(RELOAD_DELAY * 2).await;
        assert!(
            no_more_pushes(&mut f.events),
            "the confirmed write changes nothing"
        );
    }

    #[tokio::test]
    async fn a_failed_write_takes_the_pin_back() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        mount_document_write(&f, Duration::from_millis(50), false).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        let session = f.session.clone();
        let room_id = f.room_id.clone();
        let write = tokio::spawn(async move {
            session
                .set_thread_pin(room_id, event_id!("$t").to_owned(), true)
                .await
        });

        let shown = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            shown.as_slice(),
            [ThreadSidebarChange::Document { pins, .. }] if pins.len() == 1
        ));
        write.await.unwrap().unwrap_err();
        let reverted = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            reverted.as_slice(),
            [ThreadSidebarChange::Document { pins, .. }] if pins.is_empty()
        ));
    }

    #[tokio::test]
    async fn a_write_right_after_subscribing_is_not_lost() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        f.session.signal_thread_sidebar(ThreadSidebarSignal::Write {
            room_id: f.room_id.clone(),
            event_id: event("t"),
            pin: true,
            enabled: true,
        });

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            changes.as_slice(),
            [ThreadSidebarChange::Document { pins, .. }] if pins.len() == 1
        ));
    }

    #[tokio::test]
    async fn a_synced_document_change_is_read_once_for_a_burst() {
        let mut f = fixture().await;
        Mock::given(method("GET"))
            .and(path_regex(
                r"/account_data/moe\.sable\.next\.thread_sidebar$",
            ))
            .respond_with(ResponseTemplate::new(404).set_body_json(
                json!({ "errcode": "M_NOT_FOUND", "error": "no such account data" }),
            ))
            .up_to_n_times(1)
            .with_priority(1)
            .mount(f.server.server())
            .await;
        mount_document(&f, &["p"]).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();
        assert_eq!(opened.sidebar.pins, Vec::<ThreadRefView>::new());

        for _ in 0..3 {
            f.session
                .signal_thread_sidebar(ThreadSidebarSignal::Document);
        }

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            changes.as_slice(),
            [ThreadSidebarChange::Document { pins, .. }] if pins.len() == 1
        ));
        tokio::time::sleep(RELOAD_DELAY * 2).await;
        assert!(no_more_pushes(&mut f.events));
        assert_eq!(
            requests_to(&f, "/account_data/moe.sable.next.thread_sidebar").await,
            2,
            "one read to subscribe and one for the whole burst"
        );
    }

    fn thread_json(
        f: &Fixture,
        name: &str,
        sender: &str,
        latest_sender: &str,
        replies: u32,
        participated: bool,
        at: u64,
    ) -> Value {
        json!({
            "type": "m.room.message", "event_id": format!("${name}"), "sender": sender,
            "origin_server_ts": at, "room_id": f.room_id,
            "content": { "msgtype": "m.text", "body": name },
            "unsigned": { "m.relations": { "m.thread": {
                "count": replies, "current_user_participated": participated,
                "latest_event": {
                    "event_id": format!("${name}-latest"), "type": "m.room.message",
                    "sender": latest_sender, "origin_server_ts": at,
                    "content": { "msgtype": "m.text", "body": "reply" }
                }
            } } }
        })
    }

    async fn mount_threads(f: &Fixture, chunk: Vec<Value>) {
        Mock::given(method("GET"))
            .and(path(format!(
                "/_matrix/client/v1/rooms/{}/threads",
                f.room_id
            )))
            .and(query_param("include", "participated"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "chunk": chunk })))
            .mount(f.server.server())
            .await;
    }

    async fn mount_replies(f: &Fixture, name: &str, senders: &[&str]) {
        let chunk: Vec<Value> = senders
            .iter()
            .enumerate()
            .map(|(index, sender)| {
                json!({
                    "type": "m.room.message", "event_id": format!("${name}-r{index}"),
                    "sender": sender, "origin_server_ts": 1, "room_id": f.room_id,
                    "content": { "msgtype": "m.text", "body": "reply" }
                })
            })
            .collect();
        Mock::given(method("GET"))
            .and(path(format!(
                "/_matrix/client/v1/rooms/{}/relations/${name}/m.thread",
                f.room_id
            )))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "chunk": chunk })))
            .mount(f.server.server())
            .await;
    }

    fn listed_ids(changes: &[ThreadSidebarChange]) -> Vec<String> {
        let mut ids: Vec<String> = changes
            .iter()
            .filter_map(|change| match change {
                ThreadSidebarChange::Thread { root_id, .. } => Some(root_id.to_string()),
                _ => None,
            })
            .collect();
        ids.sort();
        ids
    }

    #[tokio::test]
    async fn discovery_lists_what_the_account_took_part_in_and_verifies_the_rest() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        let me = user(&f);
        let now = now_ms();
        mount_threads(
            &f,
            vec![
                thread_json(&f, "own", &me, BOB, 2, true, now),
                thread_json(&f, "last", BOB, &me, 3, true, now),
                thread_json(&f, "joined", BOB, BOB, 2, true, now),
                thread_json(&f, "spoofed", BOB, BOB, 2, true, now),
                thread_json(&f, "stranger", BOB, BOB, 2, false, now),
                thread_json(&f, "old", &me, &me, 2, true, now - ACTIVITY_WINDOW_MS - 10),
            ],
        )
        .await;
        mount_replies(&f, "joined", &[BOB, &me]).await;
        mount_replies(&f, "spoofed", &[BOB, BOB]).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        f.session
            .discover_threads(opened.subscription, vec![f.room_id.clone()], true)
            .unwrap();

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert_eq!(listed_ids(&changes), ["$joined", "$last", "$own"]);
        assert!(changes.iter().all(|change| match change {
            ThreadSidebarChange::Thread { root, active, .. } => root.is_some() && *active,
            _ => true,
        }));
        assert_eq!(requests_to(&f, "/threads").await, 1);
        assert_eq!(
            requests_to(&f, "/relations/").await,
            2,
            "only the doubtful ones"
        );
    }

    #[tokio::test]
    async fn a_second_search_reuses_the_checked_replies() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        let me = user(&f);
        mount_threads(
            &f,
            vec![thread_json(&f, "joined", BOB, BOB, 2, true, now_ms())],
        )
        .await;
        mount_replies(&f, "joined", &[BOB, &me]).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();
        f.session
            .discover_threads(opened.subscription, vec![f.room_id.clone()], true)
            .unwrap();
        next_changes(&mut f.events, opened.subscription).await;

        f.session
            .signal_thread_sidebar(ThreadSidebarSignal::Gap { room_id: None });
        next_changes(&mut f.events, opened.subscription).await;
        f.session
            .discover_threads(opened.subscription, vec![f.room_id.clone()], true)
            .unwrap();
        tokio::time::timeout(Duration::from_secs(10), async {
            while requests_to(&f, "/threads").await < 2 {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("the stale room was searched again");

        assert_eq!(requests_to(&f, "/relations/").await, 1);
    }

    struct EndlessPages(Arc<AtomicUsize>);

    impl Respond for EndlessPages {
        fn respond(&self, _: &Request) -> ResponseTemplate {
            let page = self.0.fetch_add(1, Ordering::SeqCst);
            let at = now_ms();
            ResponseTemplate::new(200).set_body_json(json!({
                "chunk": [{
                    "type": "m.room.message", "event_id": format!("$page{page}"),
                    "sender": ME, "origin_server_ts": at, "room_id": ROOM,
                    "content": { "msgtype": "m.text", "body": "root" },
                    "unsigned": { "m.relations": { "m.thread": {
                        "count": 2, "current_user_participated": true,
                        "latest_event": {
                            "event_id": format!("$page{page}-latest"), "type": "m.room.message",
                            "sender": BOB, "origin_server_ts": at,
                            "content": { "msgtype": "m.text", "body": "reply" }
                        }
                    } } }
                }],
                "next_batch": format!("page{}", page + 1),
            }))
        }
    }

    #[tokio::test]
    async fn discovery_reads_no_more_than_five_pages() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        let pages = Arc::new(AtomicUsize::new(0));
        Mock::given(method("GET"))
            .and(path_regex(r"/rooms/.*/threads$"))
            .respond_with(EndlessPages(pages.clone()))
            .mount(f.server.server())
            .await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        f.session
            .discover_threads(opened.subscription, vec![f.room_id.clone()], true)
            .unwrap();

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert_eq!(listed_ids(&changes).len(), MAX_DISCOVERY_PAGES);
        assert_eq!(pages.load(Ordering::SeqCst), MAX_DISCOVERY_PAGES);
    }

    #[tokio::test]
    async fn a_reply_through_sync_lists_its_thread_without_asking_the_server() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        mount_threads(&f, Vec::new()).await;
        let me = user(&f);
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();
        f.session
            .discover_threads(opened.subscription, vec![f.room_id.clone()], true)
            .unwrap();
        for _ in 0..40 {
            if requests_to(&f, "/threads").await > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        while f.events.try_recv().is_ok() {}

        f.server
            .sync_room(
                &f.client,
                matrix_sdk_test::JoinedRoomBuilder::new(&f.room_id).add_timeline_event(
                    Raw::new(&json!({
                        "type": "m.room.message", "event_id": "$reply", "sender": me,
                        "origin_server_ts": now_ms(),
                        "content": {
                            "msgtype": "m.text", "body": "hi",
                            "m.relates_to": { "rel_type": "m.thread", "event_id": "$root" }
                        }
                    }))
                    .unwrap()
                    .cast_unchecked(),
                ),
            )
            .await;

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert_eq!(listed_ids(&changes), ["$root"]);
    }

    #[tokio::test]
    async fn unsubscribing_stops_the_pushes() {
        let mut f = fixture().await;
        mount_empty_document(&f).await;
        let opened = f.session.subscribe_thread_sidebar().await.unwrap();

        UnsubscribeParams {
            subscription: opened.subscription,
        }
        .run(&f.session)
        .await
        .unwrap();
        f.session.signal_thread_sidebar(ThreadSidebarSignal::Write {
            room_id: f.room_id.clone(),
            event_id: event("t"),
            pin: true,
            enabled: true,
        });
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
        assert!(f.session.state().subscriptions.lock().is_empty());
        assert!(
            f.session
                .discover_threads(opened.subscription, vec![f.room_id.clone()], true)
                .is_err()
        );
    }

    #[test]
    fn the_wire_names_are_stable() {
        let change = ThreadSidebarChange::Stale { room_ids: None };

        assert_eq!(
            serde_json::to_value(change).unwrap(),
            json!({ "op": "stale", "room_ids": null })
        );
    }
}
