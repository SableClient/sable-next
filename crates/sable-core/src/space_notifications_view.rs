//! The notification modes spaces set for the rooms below them, as a view the core keeps
//! current. The same task gives every room without a rule of its own its space's mode.

use std::collections::{BTreeMap, HashMap};
use std::pin::pin;
use std::sync::Arc;

use futures_util::future::{Fuse, FusedFuture, FutureExt};
use matrix_sdk::executor::{JoinHandleExt, spawn};
use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk_ui::sync_service::State as SyncState;
use sable_model::space_graph::RoomSpacesView;
use serde::Serialize;
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::watch;

use crate::SignedIn;
use crate::account_documents::SpaceNotifications;
use crate::protocol::RoomKind;
use crate::protocol::{
    CoreEvent, NotificationModeView, RoomListItemView, RoomSpaceModeView, RoomStateView, RpcError,
    SpaceNotificationView, SpaceNotificationsView, SubscriptionId,
};
use crate::view_task::{Deadline, RELOAD_DELAY, Retry};

/// Later changes arrive as `space_notifications_view_changed` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeSpaceNotificationsOk {
    pub subscription: SubscriptionId,
    pub notifications: SpaceNotificationsView,
}

type RoomModes = BTreeMap<OwnedRoomId, NotificationModeView>;

#[derive(Debug, Clone)]
pub(crate) enum SpaceNotificationSignal {
    Changed,
    /// What a write by this device left behind, applied without waiting for it to sync back.
    Written(SpaceNotifications),
}

#[derive(Debug, PartialEq, Eq)]
struct ListedRoom {
    room_id: OwnedRoomId,
    is_space: bool,
    rule: Option<NotificationModeView>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct ListedRooms {
    rooms: Vec<ListedRoom>,
    spaces: Arc<Vec<RoomSpacesView>>,
}

#[derive(Debug, Default, PartialEq, Eq)]
struct SpaceModeChange {
    writes: Vec<(OwnedRoomId, Option<NotificationModeView>)>,
    rooms: u32,
}

impl ListedRooms {
    pub(crate) fn new(rows: &[RoomListItemView], spaces: Arc<Vec<RoomSpacesView>>) -> Self {
        let rooms = rows
            .iter()
            .filter(|row| row.state == RoomStateView::Joined)
            .map(|row| ListedRoom {
                room_id: row.room_id.clone(),
                is_space: row.room_kind == Some(RoomKind::Space),
                rule: row.notification.room,
            })
            .collect();
        Self { rooms, spaces }
    }

    /// The mode of the nearest space that sets one, for each room below such a space.
    /// A space with a mode of its own takes that one.
    fn space_modes(&self, notifications: &SpaceNotifications) -> RoomModes {
        if notifications.modes.is_empty() {
            return RoomModes::new();
        }
        let modes: HashMap<&str, NotificationModeView> = notifications
            .modes
            .iter()
            .map(|(space_id, mode)| (space_id.as_str(), *mode))
            .collect();
        let spaces: HashMap<&str, &RoomSpacesView> = self
            .spaces
            .iter()
            .map(|spaces| (spaces.room_id.as_str(), spaces))
            .collect();
        self.rooms
            .iter()
            .filter_map(|room| {
                let above = spaces.get(room.room_id.as_str())?;
                let mode = modes.get(room.room_id.as_str()).or_else(|| {
                    above
                        .levels
                        .iter()
                        .flatten()
                        .find_map(|space_id| modes.get(space_id.as_str()))
                })?;
                Some((room.room_id.clone(), *mode))
            })
            .collect()
    }

    fn followed(&self, notifications: &SpaceNotifications) -> RoomModes {
        let mut modes = self.space_modes(notifications);
        modes.retain(|room_id, _| !notifications.exempt.contains(room_id));
        modes
    }

    /// `tried` holds the modes written last, which the list may not show yet.
    fn writes(
        &self,
        notifications: &SpaceNotifications,
        tried: &mut RoomModes,
    ) -> Vec<(OwnedRoomId, Option<NotificationModeView>)> {
        let followed = self.followed(notifications);
        let mut writes = Vec::new();
        let mut unset = RoomModes::new();
        for room in &self.rooms {
            let last = tried.get(&room.room_id).copied();
            let now = followed.get(&room.room_id).copied();
            if now != last && (room.rule.is_none() || room.rule == last) {
                writes.push((room.room_id.clone(), now));
            }
            if let Some(mode) = now.filter(|_| room.rule.is_none()) {
                unset.insert(room.room_id.clone(), mode);
            }
        }
        *tried = unset;
        writes
    }

    /// Moves the rooms that carry the old mode of `space_id`. A room with a mode of its
    /// own keeps it, and one without a rule is left to the view's task.
    fn change(
        &self,
        space_id: &OwnedRoomId,
        before: &SpaceNotifications,
        after: &SpaceNotifications,
    ) -> SpaceModeChange {
        let was = self.followed(before);
        let now = self.followed(after);
        let mut change = SpaceModeChange::default();
        for room in &self.rooms {
            if room.room_id == *space_id {
                let mode = after.modes.get(space_id).copied();
                if room.rule != mode {
                    change.writes.push((space_id.clone(), mode));
                }
                continue;
            }
            let was = was.get(&room.room_id).copied();
            let now = now.get(&room.room_id).copied();
            if was == now || (room.rule.is_some() && room.rule != was) {
                continue;
            }
            if !room.is_space {
                change.rooms += 1;
            }
            if room.rule.is_some() {
                change.writes.push((room.room_id.clone(), now));
            }
        }
        change
    }

    fn view(&self, notifications: &SpaceNotifications) -> SpaceNotificationsView {
        SpaceNotificationsView {
            spaces: notifications
                .modes
                .iter()
                .map(|(space_id, mode)| SpaceNotificationView {
                    space_id: space_id.clone(),
                    mode: *mode,
                })
                .collect(),
            exempt_rooms: notifications.exempt.iter().cloned().collect(),
            rooms: self
                .space_modes(notifications)
                .into_iter()
                .map(|(room_id, mode)| RoomSpaceModeView { room_id, mode })
                .collect(),
        }
    }
}

impl SignedIn {
    pub(crate) fn publish_listed_rooms(&self, rooms: ListedRooms) {
        self.state().listed_rooms.send_if_modified(|current| {
            let changed = **current != rooms;
            if changed {
                *current = Arc::new(rooms);
            }
            changed
        });
    }

    pub(crate) async fn set_space_mode(
        &self,
        space_id: OwnedRoomId,
        mode: Option<NotificationModeView>,
    ) -> Result<u32, RpcError> {
        let mut before = SpaceNotifications::default();
        let after = self
            .update_space_notifications(|notifications| {
                before = notifications.clone();
                match mode {
                    Some(mode) => notifications.modes.insert(space_id.clone(), mode),
                    None => notifications.modes.remove(&space_id),
                };
            })
            .await?;
        let rooms = self.state().listed_rooms.borrow().clone();
        let change = rooms.change(&space_id, &before, &after);
        self.signal(SpaceNotificationSignal::Written(after));
        self.set_room_modes(change.writes).await?;
        Ok(change.rooms)
    }

    /// The room's own rule goes while the room is exempt, or the view's task could give it
    /// the space's mode first and have that removed.
    pub(crate) async fn set_space_exempt(
        &self,
        room_id: OwnedRoomId,
        exempt: bool,
    ) -> Result<(), RpcError> {
        self.room(&room_id)?;
        let no_rule = vec![(room_id.clone(), None)];
        if !exempt {
            self.set_room_modes(no_rule.clone()).await?;
        }
        let after = self
            .update_space_notifications(|notifications| {
                if exempt {
                    notifications.exempt.insert(room_id);
                } else {
                    notifications.exempt.remove(&room_id);
                }
            })
            .await?;
        self.signal(SpaceNotificationSignal::Written(after));
        if exempt {
            self.set_room_modes(no_rule).await?;
        }
        Ok(())
    }

    pub(crate) async fn subscribe_space_notifications(
        &self,
    ) -> Result<SubscribeSpaceNotificationsOk, RpcError> {
        let signals = self.signals::<SpaceNotificationSignal>();
        let rooms = self.state().listed_rooms.subscribe();
        let subscription = self.core().allocate_subscription();
        let read = self.space_notifications().await;
        let failed = read.is_err();
        let stored = read.unwrap_or_else(|error| {
            tracing::debug!(?error, "space notification modes unavailable");
            SpaceNotifications::default()
        });
        let notifications = rooms.borrow().view(&stored);
        let shown = notifications.clone();
        self.register_view(subscription, |session| async move {
            run(
                &session,
                subscription,
                signals,
                rooms,
                stored,
                shown,
                failed,
            )
            .await;
        })?;
        Ok(SubscribeSpaceNotificationsOk {
            subscription,
            notifications,
        })
    }
}

async fn run(
    session: &SignedIn,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<SpaceNotificationSignal>,
    mut rooms: watch::Receiver<Arc<ListedRooms>>,
    mut stored: SpaceNotifications,
    mut shown: SpaceNotificationsView,
    failed: bool,
) {
    let mut sync = session.sync_service().state();
    let mut retry = Retry::after(failed);
    let mut write_failed = false;
    let mut reload_at = Deadline::default();
    let mut writing = pin!(Fuse::terminated());
    // Kept after a failure, so a rejected write is not repeated on every room list change.
    let mut tried = RoomModes::new();

    loop {
        let listed = rooms.borrow_and_update().clone();
        let next = listed.view(&stored);
        if next != shown {
            shown = next;
            session.emit_if_current(CoreEvent::SpaceNotificationsViewChanged {
                subscription,
                notifications: shown.clone(),
            });
        }
        // Until the reload, `stored` can still hold a mode another device just removed.
        if writing.is_terminated() && reload_at.remaining().is_none() {
            let writes = listed.writes(&stored, &mut tried);
            if !writes.is_empty() {
                let session = session.clone();
                let write = spawn(async move { session.set_room_modes(writes).await });
                writing.set(write.abort_on_drop().fuse());
            }
        }

        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(SpaceNotificationSignal::Written(written)) => stored = written,
                Ok(SpaceNotificationSignal::Changed) | Err(RecvError::Lagged(_)) => {
                    reload_at.request(RELOAD_DELAY);
                }
                Err(RecvError::Closed) => return,
            },
            changed = rooms.changed() => if changed.is_err() {
                return;
            },
            written = &mut writing => if !matches!(written, Ok(Ok(()))) {
                tracing::warn!(?written, "space notification mode not applied");
                write_failed = true;
            },
            state = sync.next() => match state {
                Some(SyncState::Running) if write_failed || retry.has_failed() => {
                    write_failed = false;
                    retry = Retry::default();
                    tried.clear();
                    reload_at.request(RELOAD_DELAY);
                }
                Some(_) => {}
                None => return,
            },
            () = retry.due() => reload_at.request(RELOAD_DELAY),
            () = reload_at.due() => {
                reload_at.clear();
                let read = session.space_notifications().await;
                retry.loaded(read.is_ok());
                match read {
                    Ok(next) => stored = next,
                    Err(error) => {
                        tracing::debug!(?error, "space notification modes unavailable");
                    }
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "space_notifications_view_tests.rs"]
mod tests;
