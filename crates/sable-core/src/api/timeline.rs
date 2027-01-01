use std::sync::Arc;
use std::sync::atomic::Ordering;

use matrix_sdk::room::{ListThreadsOptions, Receipts};
use matrix_sdk::ruma::api::Direction;
use matrix_sdk::ruma::api::client::receipt::create_receipt::v3::ReceiptType;
use matrix_sdk::ruma::api::client::room::get_event_by_timestamp;
use matrix_sdk::ruma::api::client::threads::get_threads::v1::IncludeThreads;
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::events::fully_read::FullyReadEventContent;
use matrix_sdk::ruma::events::receipt::{ReceiptThread, ReceiptType as StoredReceiptType};
use matrix_sdk::ruma::{
    EventId, MilliSecondsSinceUnixEpoch, OwnedEventId, OwnedRoomId, UInt, UserId,
};
use matrix_sdk_base::read_receipts::ReadReceipts;
use matrix_sdk_ui::timeline::{RoomExt, Timeline, TimelineFocus};
use sable_macros::rpc;
use serde::{Deserialize, Serialize};

use super::{Json, SessionHandler};
use crate::protocol::{
    EditVersionView, PaginationDirection, PinReadStateView, RelationsView, RoomListOptionsView,
    RpcCode, RpcError, SubscriptionId, ThreadPreviewsView, ThreadReplyView, TimelineItemView,
    UnredactedEventView,
};
use crate::thread_list_view::ThreadsCommand;
use crate::thread_receipts::thread_receipts;
use crate::timelines::receipt_thread_root;
use crate::widgets::RelationsFilter;
use crate::{Core, ResultExt, SignedIn, SubscriptionKind, view};

pub use crate::messages::EventSourceOk;
pub use crate::pin_view::SubscribePinsOk;
pub use crate::subscriptions::{
    SubscribeOk, SubscribeParams, SubscribeRoomListOk, WarmRoomsParams,
};
pub use crate::thread_list_view::{
    SubscribeThreadsOk, ThreadReadDiagnostics, TimelineReadDiagnostics, UnreadDiagnosticsView,
};
pub use crate::thread_sidebar_view::SubscribeThreadSidebarOk;
pub use crate::timelines::TimelineFocusView;

domain! {
    subscribe_room_list,
    set_room_list_options,
    subscribe,
    unsubscribe,
    warm_rooms,
    paginate,
    fetch_event_details,
    event_items,
    events,
    timestamp_to_event,
    subscribe_threads,
    load_threads,
    set_thread_previews,
    mark_thread_read,
    thread_replies,
    event_source,
    unredacted_event,
    edit_history,
    mark_read,
    set_fully_read,
    mark_unread,
    read_marker,
    unread_diagnostics,
    room_event_relations,
    pinned_events,
    set_pinned,
    mark_pins_seen,
    subscribe_pins,
    resolve_pins,
    subscribe_thread_sidebar,
    discover_threads,
}

#[derive(Debug, Default, Deserialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeRoomListParams {
    #[serde(default)]
    pub options: RoomListOptionsView,
}

impl SessionHandler for SubscribeRoomListParams {
    type Ok = SubscribeRoomListOk;

    async fn run(self, session: &SignedIn) -> Result<SubscribeRoomListOk, RpcError> {
        session.subscribe_room_list(self.options).await
    }
}

#[rpc]
fn set_room_list_options(core: &Arc<Core>, options: RoomListOptionsView) -> Result<(), RpcError> {
    core.room_list_options.send_replace(options);
    Ok(())
}

#[rpc(foreground)]
async fn subscribe(session: &SignedIn, params: SubscribeParams) -> Result<SubscribeOk, RpcError> {
    session.subscribe_timeline(params).await
}

#[rpc]
async fn unsubscribe(session: &SignedIn, subscription: SubscriptionId) -> Result<(), RpcError> {
    let session_state = session.state();
    let mut subscribed = session_state.subscriptions.rooms.lock().await;
    let Some(removed) = session_state
        .subscriptions
        .open
        .lock()
        .remove(&subscription)
    else {
        return Err(RpcCode::UnknownSubscription.into());
    };
    let has_room = removed.kind.room().is_some();
    drop(removed);
    if has_room {
        session.sync_timeline_rooms_locked(&mut subscribed).await?;
    }
    Ok(())
}

#[rpc]
async fn warm_rooms(session: &SignedIn, params: WarmRoomsParams) -> Result<(), RpcError> {
    session.warm_rooms(params).await
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct PaginateOk {
    pub direction: PaginationDirection,
    pub reached_end: bool,
    /// The page added items, so a timeline diff carrying them follows. It can arrive after
    /// this reply.
    pub added: bool,
}

#[rpc(foreground, ends_with_session)]
async fn paginate(
    session: &SignedIn,
    subscription: SubscriptionId,
    direction: PaginationDirection,
    count: u16,
) -> Result<PaginateOk, RpcError> {
    let (timeline, focused, thread) = session
        .state()
        .subscriptions
        .open
        .lock()
        .get(&subscription)
        .and_then(|subscription| {
            subscription.timeline.clone().map(|timeline| {
                (
                    timeline,
                    matches!(subscription.kind, SubscriptionKind::FocusedTimeline(_)),
                    subscription.thread_root.is_some(),
                )
            })
        })
        .ok_or(RpcCode::UnknownSubscription)?;
    if matches!(direction, PaginationDirection::Forward) && !focused {
        return Err(RpcCode::InvalidPaginationDirection.into());
    }
    if matches!(direction, PaginationDirection::Forward) && thread {
        return Ok(PaginateOk {
            direction,
            reached_end: true,
            added: false,
        });
    }
    let before = timeline.items().await.len();
    let reached_end = match direction {
        PaginationDirection::Backward => timeline.paginate_backwards(count).await,
        PaginationDirection::Forward => timeline.paginate_forwards(count).await,
    }
    .or_failed(session.core(), "paginate")?;

    Ok(PaginateOk {
        direction,
        reached_end,
        added: timeline.items().await.len() > before,
    })
}

/// The details arrive as a timeline diff.
#[rpc]
async fn fetch_event_details(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    /// The timeline showing the event, since a linked message's context is not the live one.
    #[serde(default)]
    subscription: Option<SubscriptionId>,
) -> Result<(), RpcError> {
    session
        .fetch_event_details(&room_id, &event_id, thread_root.as_ref(), subscription)
        .await
}

#[rpc]
async fn event_items(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_ids: Vec<OwnedEventId>,
) -> Result<Vec<TimelineItemView>, RpcError> {
    session.event_items(&room_id, &event_ids).await
}

#[rpc]
async fn events(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    #[serde(default)] msgtype: Option<String>,
    #[serde(default)] state_key: Option<String>,
    limit: u32,
    #[serde(default)] since: Option<OwnedEventId>,
) -> Result<Vec<Json>, RpcError> {
    session
        .room_timeline_events(
            &room_id,
            &event_type,
            msgtype.as_deref(),
            state_key.as_deref(),
            limit,
            since.as_ref(),
        )
        .await
        .map(|events| events.into_iter().map(Json).collect())
}

#[rpc]
async fn timestamp_to_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    ts: u64,
    direction: PaginationDirection,
) -> Result<Option<String>, RpcError> {
    let request = get_event_by_timestamp::v1::Request::new(
        room_id,
        MilliSecondsSinceUnixEpoch(UInt::new_saturating(ts)),
        match direction {
            PaginationDirection::Backward => Direction::Backward,
            PaginationDirection::Forward => Direction::Forward,
        },
    );

    match session.client().send(request).await {
        Ok(response) => Ok(Some(response.event_id.to_string())),
        Err(error) if error.client_api_error_kind() == Some(&ErrorKind::NotFound) => Ok(None),
        Err(error) => Err(session.core().rpc_error("timestamp_to_event", &error)),
    }
}

pub(crate) struct ThreadPage {
    pub(crate) roots: Vec<TimelineItemView>,
    pub(crate) next_batch: Option<String>,
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_threads(
    session: &SignedIn,
    room_id: OwnedRoomId,
    previews: ThreadPreviewsView,
) -> Result<SubscribeThreadsOk, RpcError> {
    session.subscribe_threads(room_id, previews).await
}

/// Reads the next page with `more`, and the pages already listed again without.
#[rpc]
async fn load_threads(
    session: &SignedIn,
    subscription: SubscriptionId,
    more: bool,
) -> Result<(), RpcError> {
    session.load_threads(subscription, more).await
}

#[rpc]
fn set_thread_previews(
    session: &SignedIn,
    subscription: SubscriptionId,
    previews: ThreadPreviewsView,
) -> Result<(), RpcError> {
    session.command_threads(subscription, ThreadsCommand::Previews(previews))
}

#[derive(Debug, Deserialize)]
#[sable_macros::wire]
pub struct ThreadReadUpTo {
    pub event_id: OwnedEventId,
    pub timestamp: u64,
}

/// Shows a thread as read ahead of its receipt, up to `reply` or else its latest one.
#[rpc]
fn mark_thread_read(
    session: &SignedIn,
    subscription: SubscriptionId,
    root_event_id: OwnedEventId,
    #[serde(default)] reply: Option<ThreadReadUpTo>,
) -> Result<(), RpcError> {
    session.command_threads(
        subscription,
        ThreadsCommand::MarkRead {
            root_id: root_event_id,
            reply: reply.map(|reply| (reply.event_id, reply.timestamp)),
        },
    )
}

impl SignedIn {
    pub(crate) async fn list_thread_roots(
        &self,
        room_id: &OwnedRoomId,
        from: Option<String>,
        participated: bool,
    ) -> Result<ThreadPage, RpcError> {
        let room = self.room(room_id)?;
        let options = ListThreadsOptions {
            from,
            limit: Some(UInt::from(50u32)),
            include_threads: if participated {
                IncludeThreads::Participated
            } else {
                IncludeThreads::All
            },
        };
        let threads = room
            .list_threads(options)
            .await
            .or_failed(self.core(), "list_threads")?;

        let push = room.push_context().await.ok().flatten();
        let roots = futures_util::future::join_all(
            threads
                .chunk
                .into_iter()
                .map(|event| self.standalone_item(&room, event, None, push.as_ref())),
        )
        .await
        .into_iter()
        .flatten()
        .collect();

        Ok(ThreadPage {
            roots,
            next_batch: threads.prev_batch_token,
        })
    }

    pub(crate) async fn thread_replies(
        &self,
        room_id: &OwnedRoomId,
        root_event_id: &OwnedEventId,
        limit: u32,
    ) -> Result<Vec<ThreadReplyView>, RpcError> {
        let page = self
            .room_event_relations(
                room_id,
                root_event_id,
                RelationsFilter {
                    rel_type: Some("m.thread"),
                    event_type: None,
                    from: None,
                    to: None,
                    limit: Some(limit),
                    direction: Some(PaginationDirection::Backward),
                },
            )
            .await?;
        Ok(page.chunk.iter().filter_map(view::thread_reply).collect())
    }
}

#[rpc]
async fn thread_replies(
    session: &SignedIn,
    room_id: OwnedRoomId,
    root_event_id: OwnedEventId,
    #[serde(default)] limit: Option<u32>,
) -> Result<Vec<ThreadReplyView>, RpcError> {
    session
        .thread_replies(&room_id, &root_event_id, limit.unwrap_or(50))
        .await
}

#[rpc]
async fn event_source(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    include_original: bool,
) -> Result<EventSourceOk, RpcError> {
    session
        .event_source(&room_id, &event_id, include_original)
        .await
}

#[rpc]
async fn unredacted_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
) -> Result<UnredactedEventView, RpcError> {
    session.unredacted_event(&room_id, &event_id).await
}

#[rpc]
async fn edit_history(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
) -> Result<Vec<EditVersionView>, RpcError> {
    session.edit_history(&room_id, &event_id).await
}

fn receipt_sent<T>(core: &Core, result: matrix_sdk::Result<T>) -> Result<(), RpcError> {
    match result {
        Ok(_) => Ok(()),
        Err(error)
            if matches!(
                error.client_api_error_kind(),
                Some(ErrorKind::NotFound | ErrorKind::InvalidParam)
            ) =>
        {
            tracing::info!(context = "mark_read", "the receipt target is gone");
            Ok(())
        }
        Err(error) => Err(core.rpc_error("mark_read", &error)),
    }
}

/// Hidden events after the last shown one, such as call memberships, still count as
/// notifications, so reading the last shown event has to cover them too.
async fn past_hidden_events(timeline: &Timeline, event_id: &EventId) -> OwnedEventId {
    let last_shown = timeline
        .items()
        .await
        .iter()
        .rev()
        .find_map(|item| item.as_event()?.event_id().map(ToOwned::to_owned));
    if last_shown.as_deref() == Some(event_id)
        && let Some(latest) = timeline.latest_event_id().await
    {
        return latest;
    }
    event_id.to_owned()
}

#[rpc]
async fn mark_read(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] event_id: Option<OwnedEventId>,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] subscription: Option<SubscriptionId>,
    #[serde(default)] fully_read: bool,
) -> Result<(), RpcError> {
    let receipt_type = if session
        .core()
        .settings
        .private_receipts
        .load(Ordering::Relaxed)
    {
        ReceiptType::ReadPrivate
    } else {
        ReceiptType::Read
    };

    let Some(event_id) = event_id else {
        let room = session.room(&room_id)?;
        let timeline = room
            .timeline_builder()
            .with_focus(TimelineFocus::Live {
                hide_threaded_events: false,
            })
            .build()
            .await
            .or_failed(session.core(), "build_mark_read_timeline")?;
        receipt_sent(
            session.core(),
            timeline.mark_as_read(receipt_type.clone()).await,
        )?;
        // The cached live timeline already hides threaded events, which is the main one.
        let main = session.timeline(&room_id).await?;
        receipt_sent(session.core(), main.mark_as_read(receipt_type).await)?;
        if fully_read {
            receipt_sent(
                session.core(),
                timeline.mark_as_read(ReceiptType::FullyRead).await,
            )?;
        }
        return Ok(());
    };

    let room = session.room(&room_id)?;
    let event_thread = receipt_thread_root(&room, &event_id, thread_root.clone()).await;
    let timeline = if event_thread == thread_root {
        session
            .subscribed_timeline(&room_id, event_thread.as_ref(), subscription)
            .await?
    } else {
        session
            .timeline_for(&room_id, event_thread.as_ref())
            .await?
    };
    let receipt_target = past_hidden_events(&timeline, &event_id).await;
    receipt_sent(
        session.core(),
        timeline
            .send_single_receipt(receipt_type, receipt_target)
            .await,
    )?;
    if fully_read && event_thread.is_none() {
        receipt_sent(
            session.core(),
            timeline
                .send_multiple_receipts(Receipts::new().fully_read_marker(event_id))
                .await,
        )?;
    }
    Ok(())
}

#[rpc]
async fn set_fully_read(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
) -> Result<(), RpcError> {
    session
        .room(&room_id)?
        .send_multiple_receipts(Receipts::new().fully_read_marker(event_id))
        .await
        .or_failed(session.core(), "set_fully_read")
}

#[rpc]
async fn mark_unread(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] read_marker: Option<OwnedEventId>,
) -> Result<(), RpcError> {
    let room = session.room(&room_id)?;

    if let Some(event_id) = read_marker {
        room.send_multiple_receipts(Receipts::new().fully_read_marker(event_id))
            .await
            .or_failed(session.core(), "mark_unread_marker")?;
    }

    room.set_unread_flag(true)
        .await
        .or_failed(session.core(), "mark_unread")
}

#[rpc]
async fn read_marker(session: &SignedIn, room_id: OwnedRoomId) -> Result<Option<String>, RpcError> {
    let room = session.room(&room_id)?;
    let fully_read = session
        .core()
        .with_open_stores(async || room.account_data_static::<FullyReadEventContent>().await)
        .await
        .or_failed(session.core(), "read_marker")?
        .and_then(|raw| raw.deserialize().ok())
        .map(|event| event.content.event_id);
    let event_id = fully_read.or_else(|| {
        room.read_receipts()
            .latest_active
            .map(|receipt| receipt.event_id)
    });
    Ok(event_id.map(|event_id| event_id.to_string()))
}

fn count(value: u64) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

async fn receipt_event_timestamp(
    room: &matrix_sdk::Room,
    event_id: &EventId,
    receipt_ts: Option<MilliSecondsSinceUnixEpoch>,
) -> Option<u64> {
    if let Ok(event) = room.load_or_fetch_event(event_id, None).await
        && let Ok(Some(ts)) = event
            .raw()
            .get_field::<MilliSecondsSinceUnixEpoch>("origin_server_ts")
    {
        return Some(ts.0.into());
    }
    receipt_ts.map(|ts| ts.0.into())
}

async fn newest_stored_receipt(
    room: &matrix_sdk::Room,
    thread: ReceiptThread,
    user_id: &UserId,
) -> Option<(OwnedEventId, Option<u64>)> {
    let (public, private) = futures_util::join!(
        room.load_user_receipt(StoredReceiptType::Read, &thread, user_id),
        room.load_user_receipt(StoredReceiptType::ReadPrivate, &thread, user_id),
    );
    let (event_id, receipt) = [public, private]
        .into_iter()
        .filter_map(|receipt| receipt.ok().flatten())
        .max_by_key(|(_, receipt)| receipt.ts)?;
    let ts = receipt_event_timestamp(room, &event_id, receipt.ts).await;
    Some((event_id, ts))
}

fn read_diagnostics(receipts: &ReadReceipts) -> TimelineReadDiagnostics {
    TimelineReadDiagnostics {
        unread: count(receipts.num_unread),
        notifying: count(receipts.num_notifications),
        highlight: count(receipts.num_mentions),
        receipt_event_id: receipts
            .latest_active
            .as_ref()
            .map(|receipt| receipt.event_id.to_string()),
    }
}

#[rpc]
async fn unread_diagnostics(
    session: &SignedIn,
    #[serde(default)] thread_roots: Vec<OwnedEventId>,
    room_id: OwnedRoomId,
) -> Result<UnreadDiagnosticsView, RpcError> {
    session.unread_diagnostics(&room_id, thread_roots).await
}

impl SignedIn {
    pub(crate) async fn unread_diagnostics(
        &self,
        room_id: &OwnedRoomId,
        thread_roots: Vec<OwnedEventId>,
    ) -> Result<UnreadDiagnosticsView, RpcError> {
        let room = self.room(room_id)?;
        let server = room.unread_notification_counts();
        let mut threads = thread_receipts(&room)
            .await
            .into_iter()
            .collect::<std::collections::BTreeMap<_, _>>();
        if let Some(cache) = room.client().event_cache() {
            for root in &thread_roots {
                if let Ok(Some(info)) = cache.thread_info(room.room_id(), root).await {
                    threads.insert(root.clone(), info.read_receipts);
                }
            }
        }
        let mut unthreaded_receipt_timestamp = None;
        let mut stored = std::collections::BTreeMap::new();
        if let Some(user_id) = room.client().user_id() {
            let (unthreaded, receipts) = self
                .core()
                .with_open_stores(async || {
                    futures_util::join!(
                        newest_stored_receipt(&room, ReceiptThread::Unthreaded, user_id),
                        futures_util::future::join_all(thread_roots.into_iter().map(|root| {
                            let room = &room;
                            async move {
                                let resolved = newest_stored_receipt(
                                    room,
                                    ReceiptThread::Thread(root.clone()),
                                    user_id,
                                )
                                .await;
                                (root, resolved)
                            }
                        },)),
                    )
                })
                .await;
            unthreaded_receipt_timestamp = unthreaded.and_then(|(_, ts)| ts);
            for (root, resolved) in receipts {
                if let Some(resolved) = resolved {
                    threads.entry(root.clone()).or_default();
                    stored.insert(root, resolved);
                }
            }
        }
        let mut thread_reads = Vec::with_capacity(threads.len());
        for (root, receipts) in threads {
            let mut read = read_diagnostics(&receipts);
            if receipts.latest_active.is_none() {
                read.unread = 0;
                read.notifying = 0;
                read.highlight = 0;
            }
            let mut receipt_timestamp = None;
            if let Some((event, ts)) = stored.remove(&root)
                && (read.receipt_event_id.is_none()
                    || read.receipt_event_id.as_deref() == Some(event.as_str()))
            {
                read.receipt_event_id = Some(event.to_string());
                receipt_timestamp = ts;
            } else if let Some(active) = &receipts.latest_active {
                receipt_timestamp = self
                    .core()
                    .with_open_stores(async || {
                        receipt_event_timestamp(&room, &active.event_id, None).await
                    })
                    .await;
            }
            thread_reads.push(ThreadReadDiagnostics {
                root_event_id: root.to_string(),
                receipt_timestamp,
                read,
            });
        }
        Ok(UnreadDiagnosticsView {
            main: read_diagnostics(&room.read_receipts()),
            server_notifications: count(server.notification_count),
            server_highlights: count(server.highlight_count),
            unthreaded_receipt_timestamp,
            threads: thread_reads,
        })
    }
}

#[rpc]
async fn room_event_relations(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] rel_type: Option<String>,
    #[serde(default)] event_type: Option<String>,
    #[serde(default)] from: Option<String>,
    #[serde(default)] to: Option<String>,
    #[serde(default)] limit: Option<u32>,
    #[serde(default)] direction: Option<PaginationDirection>,
) -> Result<RelationsView, RpcError> {
    session
        .room_event_relations(
            &room_id,
            &event_id,
            RelationsFilter {
                rel_type: rel_type.as_deref(),
                event_type: event_type.as_deref(),
                from: from.as_deref(),
                to: to.as_deref(),
                limit,
                direction,
            },
        )
        .await
}

#[rpc]
async fn pinned_events(session: &SignedIn, room_id: OwnedRoomId) -> Result<Vec<String>, RpcError> {
    let event_ids = session.pinned_events(&room_id).await?;
    Ok(event_ids.iter().map(ToString::to_string).collect())
}

#[rpc]
async fn set_pinned(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    pinned: bool,
) -> Result<Vec<String>, RpcError> {
    let event_ids = session
        .set_pinned_with_marker(&room_id, event_id, pinned)
        .await?;
    Ok(event_ids.iter().map(ToString::to_string).collect())
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_pins(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<SubscribePinsOk, RpcError> {
    session.subscribe_pins(room_id).await
}

/// Resolves the pins at `start..=stop` of the list, newest first. Ones already
/// resolved or on their way are skipped.
#[rpc]
fn resolve_pins(
    session: &SignedIn,
    subscription: SubscriptionId,
    start: u32,
    stop: u32,
) -> Result<(), RpcError> {
    session.resolve_pins(subscription, start as usize, stop as usize)
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_thread_sidebar(
    session: &SignedIn,
) -> Result<SubscribeThreadSidebarOk, RpcError> {
    session.subscribe_thread_sidebar().await
}

/// Looks for the threads this account is in among `room_ids`, a few rooms at a time. A room
/// already searched with the same `include_active` is skipped unless it went stale.
#[rpc]
fn discover_threads(
    session: &SignedIn,
    subscription: SubscriptionId,
    room_ids: Vec<OwnedRoomId>,
    /// Whether threads the account took part in or was mentioned in get listed. Pins are
    /// resolved either way.
    include_active: bool,
) -> Result<(), RpcError> {
    session.discover_threads(subscription, room_ids, include_active)
}

/// Marks `pinned_ids`, the list the reader is looking at, as seen.
#[rpc]
async fn mark_pins_seen(
    session: &SignedIn,
    room_id: OwnedRoomId,
    pinned_ids: Vec<OwnedEventId>,
) -> Result<PinReadStateView, RpcError> {
    session.mark_pins_seen(&room_id, pinned_ids).await
}
