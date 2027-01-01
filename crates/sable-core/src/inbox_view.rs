//! The notification inbox as a view the core keeps current and pushes to the frontend.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use futures_util::StreamExt;
use futures_util::stream::FuturesUnordered;
use matrix_sdk::executor::{JoinHandleExt, spawn};
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
use matrix_sdk::{Room, RoomState};
use matrix_sdk_base::RoomInfoNotableUpdate;
use matrix_sdk_ui::sync_service::State as SyncState;
use serde::Serialize;
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::watch;

use crate::SignedIn;
use crate::inbox::{InboxFilter, InboxScope};
use crate::protocol::{
    CoreEvent, InboxItemView, InboxStatusView, RpcError, SubscriptionId, VectorDiff,
};
use crate::view::list_diff;
use crate::view_task::Deadline;

/// Later changes arrive as `inbox_view_diff` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeInboxOk {
    pub subscription: SubscriptionId,
    pub items: Vec<InboxItemView>,
    pub status: InboxStatusView,
}

/// Closed with `timeline.unsubscribe`.
#[sable_macros::wire(params)]
pub struct SubscribeInboxParams {
    pub filter: InboxFilter,
    pub include_read: bool,
    /// Counts entries with a `room_id`, and rooms without one.
    pub limit: u32,
    #[serde(default)]
    pub room_id: Option<OwnedRoomId>,
    #[serde(default)]
    pub query: Option<String>,
}

/// How many entries the page shows of each room.
const ROOM_ITEMS: u32 = 5;
const SETTLE_DELAY: Duration = Duration::from_millis(100);

type Page = Result<(Vec<InboxItemView>, bool), RpcError>;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Unread {
    counts: [u64; 5],
    latest: Option<OwnedEventId>,
}

impl Unread {
    fn of(room: &Room) -> Option<Self> {
        let server = room.unread_notification_counts();
        let counts = [
            server.notification_count,
            server.highlight_count,
            room.num_unread_notifications(),
            room.num_unread_mentions(),
            room.num_unread_messages(),
        ];
        (room.state() == RoomState::Joined && counts != [0; 5]).then(|| Self {
            counts,
            latest: room.latest_event().event_id(),
        })
    }
}

#[derive(Default)]
struct Feed {
    items: Vec<InboxItemView>,
    status: InboxStatusView,
    load_failed: bool,
    catch_up_failed: bool,
    unread: HashMap<OwnedRoomId, Unread>,
    sent: Option<InboxStatusView>,
}

impl Feed {
    const fn status(&self) -> InboxStatusView {
        InboxStatusView {
            failed: self.load_failed || self.catch_up_failed,
            ..self.status
        }
    }

    fn loaded(&mut self, page: Page) -> Vec<VectorDiff<InboxItemView>> {
        match page {
            Ok((items, has_more)) => {
                let diffs = list_diff(&self.items, &items, |item| &item.event_id);
                self.items = items;
                self.status.has_more = has_more;
                self.load_failed = false;
                diffs
            }
            Err(error) => {
                tracing::debug!(?error, "inbox unavailable");
                self.load_failed = true;
                Vec::new()
            }
        }
    }

    const fn catch_up_ended(&mut self, failed: bool) {
        self.status.checking = false;
        self.status.checked = true;
        self.catch_up_failed = failed;
    }

    fn unread_changed(&mut self, room_id: OwnedRoomId, unread: Option<Unread>) -> bool {
        match unread {
            Some(unread) => self.unread.insert(room_id, unread.clone()) != Some(unread),
            None => self.unread.remove(&room_id).is_some(),
        }
    }

    fn publish(&mut self, diffs: &[VectorDiff<InboxItemView>]) -> Option<InboxStatusView> {
        let status = self.status();
        (!diffs.is_empty() || self.sent != Some(status)).then(|| {
            self.sent = Some(status);
            status
        })
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_inbox(
        &self,
        params: SubscribeInboxParams,
    ) -> Result<SubscribeInboxOk, RpcError> {
        let changes = self.state().inbox.changes();
        let rooms = self.client().room_info_notable_update_receiver();
        let subscription = self.core().allocate_subscription();

        let mut feed = Feed::default();
        for room in self.client().joined_rooms() {
            feed.unread_changed(room.room_id().to_owned(), Unread::of(&room));
        }
        feed.loaded(load(self, &params).await);
        feed.status.checking = catches_up(&params);
        feed.status.checked = !feed.status.checking;
        let items = feed.items.clone();
        let status = feed.status();
        feed.sent = Some(status);

        self.register_view(subscription, |session| async move {
            run(&session, subscription, params, feed, changes, rooms).await;
        })?;
        Ok(SubscribeInboxOk {
            subscription,
            items,
            status,
        })
    }
}

async fn load(session: &SignedIn, params: &SubscribeInboxParams) -> Page {
    let scope = InboxScope {
        room_id: params.room_id.as_deref(),
        query: params.query.as_deref(),
    };
    let by_room = params.room_id.is_none();
    let wanted = usize::try_from(params.limit).unwrap_or(usize::MAX);
    let mut limit = if by_room {
        params.limit.saturating_mul(ROOM_ITEMS)
    } else {
        params.limit
    };
    loop {
        let (mut items, has_more) = session
            .inbox_notifications(params.filter, params.include_read, limit, scope)
            .await?;
        let rooms = items
            .iter()
            .map(|item| &item.room_id)
            .collect::<HashSet<_>>()
            .len();
        if by_room && has_more && rooms < wanted {
            limit = limit.saturating_mul(2);
            continue;
        }
        let nicknames = session.core().nicknames();
        for item in &mut items {
            nicknames.apply_inbox(item);
        }
        return Ok((items, has_more || by_room && rooms > wanted));
    }
}

/// A reader of one room's whole history pages through it with `backfill_inbox` instead.
const fn catches_up(params: &SubscribeInboxParams) -> bool {
    params.room_id.is_none() || !params.include_read
}

/// Reads what the server counts as unread and the inbox does not hold yet.
async fn catch_up(session: SignedIn, room_id: Option<OwnedRoomId>) -> Result<(), RpcError> {
    while session.backfill_inbox(false, room_id.as_deref()).await?.1 {}
    Ok(())
}

async fn run(
    session: &SignedIn,
    subscription: SubscriptionId,
    params: SubscribeInboxParams,
    mut feed: Feed,
    mut entries: watch::Receiver<()>,
    mut rooms: broadcast::Receiver<RoomInfoNotableUpdate>,
) {
    let mut sync = session.sync_service().state();
    let mut reload_at = Deadline::default();
    let mut catching_up = FuturesUnordered::new();
    let start = || spawn(catch_up(session.clone(), params.room_id.clone())).abort_on_drop();
    if feed.status.checking {
        catching_up.push(start());
    }
    let mut behind = false;

    loop {
        let mut reload = false;
        tokio::select! {
            changed = entries.changed() => match changed {
                Ok(()) => reload = true,
                Err(_) => return,
            },
            update = rooms.recv() => {
                let changed = match update {
                    Ok(update) => {
                        params.room_id.as_ref().is_none_or(|room_id| *room_id == update.room_id)
                            && session.client().get_room(&update.room_id).is_some_and(|room| {
                                feed.unread_changed(update.room_id, Unread::of(&room))
                            })
                    }
                    Err(RecvError::Lagged(_)) => true,
                    Err(RecvError::Closed) => return,
                };
                if changed {
                    // Sync delivers what is new in an open room, so only the whole inbox reads
                    // the server again.
                    behind |= params.room_id.is_none();
                    reload_at.request(SETTLE_DELAY);
                }
            }
            state = sync.next() => match state {
                Some(SyncState::Running) if feed.status().failed => {
                    behind = catches_up(&params);
                    reload_at.request(SETTLE_DELAY);
                }
                Some(_) => {}
                None => return,
            },
            () = reload_at.due() => reload = true,
            Some(result) = catching_up.next() => {
                feed.catch_up_ended(!matches!(result, Ok(Ok(()))));
                // What it found has to arrive with the status that says it ended.
                reload = entries.has_changed().unwrap_or(false);
            }
        }
        let mut diffs = Vec::new();
        if reload {
            entries.mark_unchanged();
            reload_at.clear();
            diffs = feed.loaded(load(session, &params).await);
        }
        if behind && catching_up.is_empty() && reload_at.remaining().is_none() {
            behind = false;
            feed.status.checking = true;
            catching_up.push(start());
        }
        if let Some(status) = feed.publish(&diffs) {
            session.emit_if_current(CoreEvent::InboxViewDiff {
                subscription,
                diffs,
                status,
            });
        }
    }
}

#[cfg(test)]
#[path = "inbox_view_tests.rs"]
mod tests;
