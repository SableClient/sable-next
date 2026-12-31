//! The pending knocks this account can answer as a view the core keeps current and
//! pushes to the frontend.

use std::collections::{BTreeMap, BTreeSet};

use futures_util::StreamExt;
use futures_util::stream;
use matrix_sdk::ruma::events::room::join_rules::JoinRule;
use matrix_sdk::ruma::{OwnedRoomId, OwnedUserId, UserId};
use matrix_sdk_ui::sync_service::State as SyncState;
use tokio::sync::broadcast::{self, error::RecvError};

use crate::SignedIn;
use crate::api::SessionHandler;
use crate::api::members::{ListParams, SubscribeJoinRequestsOk};
use crate::member_view::MemberSignal;
use crate::protocol::{
    CoreEvent, JoinRequestRoomView, JoinRequestsView, MembershipView, RpcCode, RpcError,
    SubscriptionId,
};
use crate::view_task::{Deadline, RELOAD_DELAY};

const LOAD_CONCURRENCY: usize = 4;

pub(crate) const JOIN_RULES_EVENT: &str = "m.room.join_rules";

type Loaded = (OwnedRoomId, Result<Option<JoinRequestRoomView>, RpcError>);

struct Requests {
    user: OwnedUserId,
    rooms: BTreeMap<OwnedRoomId, JoinRequestRoomView>,
    failed: BTreeSet<OwnedRoomId>,
    stale: BTreeSet<OwnedRoomId>,
    shown: JoinRequestsView,
}

impl Requests {
    fn new(user: OwnedUserId) -> Self {
        Self {
            user,
            rooms: BTreeMap::new(),
            failed: BTreeSet::new(),
            stale: BTreeSet::new(),
            shown: JoinRequestsView::default(),
        }
    }

    fn signal(&mut self, signal: MemberSignal) {
        let room_id = match signal {
            MemberSignal::Member { room_id, member } => {
                let concerned = member.is_none_or(|member| {
                    member.membership == MembershipView::Knock
                        || member.user_id == self.user
                        || self.is_listed(&room_id, &member.user_id)
                });
                if !concerned {
                    return;
                }
                room_id
            }
            MemberSignal::PowerLevels { room_id } | MemberSignal::JoinRules { room_id } => room_id,
            MemberSignal::PowerLevelSet { .. } => return,
        };
        self.stale.insert(room_id);
    }

    fn reload_all(&mut self, joined: BTreeSet<OwnedRoomId>) {
        self.stale.extend(joined);
        self.stale.extend(self.rooms.keys().cloned());
        self.stale.extend(self.failed.iter().cloned());
    }

    fn is_listed(&self, room_id: &OwnedRoomId, user_id: &UserId) -> bool {
        self.rooms
            .get(room_id)
            .is_some_and(|room| room.members.iter().any(|member| member.user_id == user_id))
    }

    fn loaded(&mut self, (room_id, result): Loaded) {
        self.failed.remove(&room_id);
        match result {
            Ok(Some(room)) => {
                self.rooms.insert(room_id, room);
            }
            Ok(None) => {
                self.rooms.remove(&room_id);
            }
            Err(error) => {
                tracing::debug!(?error, %room_id, "join requests unavailable");
                self.failed.insert(room_id);
            }
        }
    }

    fn flush(&mut self) -> Option<JoinRequestsView> {
        let next = JoinRequestsView {
            rooms: self.rooms.values().cloned().collect(),
            failed: !self.failed.is_empty(),
        };
        (next != self.shown).then(|| {
            self.shown = next.clone();
            next
        })
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_join_requests(
        &self,
    ) -> Result<SubscribeJoinRequestsOk, RpcError> {
        let signals = self.state().member_signals.subscribe();
        let user = self
            .client()
            .user_id()
            .map(ToOwned::to_owned)
            .ok_or(RpcCode::NotLoggedIn)?;
        let subscription = self.core().allocate_subscription();

        let mut requests = Requests::new(user);
        for room in self.load_join_requests(self.joined_room_ids()).await {
            requests.loaded(room);
        }
        requests.flush();
        let opened = requests.shown.clone();

        self.register_view(subscription, |session| async move {
            run(&session, subscription, signals, requests).await;
        })?;
        Ok(SubscribeJoinRequestsOk {
            subscription,
            requests: opened,
        })
    }

    fn joined_room_ids(&self) -> BTreeSet<OwnedRoomId> {
        self.client()
            .joined_rooms()
            .iter()
            .map(|room| room.room_id().to_owned())
            .collect()
    }

    async fn load_join_requests(&self, room_ids: BTreeSet<OwnedRoomId>) -> Vec<Loaded> {
        stream::iter(room_ids)
            .map(|room_id| async {
                let requests = self.room_join_requests(&room_id).await;
                (room_id, requests)
            })
            .buffer_unordered(LOAD_CONCURRENCY)
            .collect()
            .await
    }

    /// `None` when nobody asks to join, or the account could not answer them.
    async fn room_join_requests(
        &self,
        room_id: &OwnedRoomId,
    ) -> Result<Option<JoinRequestRoomView>, RpcError> {
        let takes_requests = self.client().get_room(room_id).is_some_and(|room| {
            room.state() == matrix_sdk::RoomState::Joined
                && matches!(
                    room.join_rule(),
                    Some(JoinRule::Knock | JoinRule::KnockRestricted(_))
                )
        });
        if !takes_requests {
            return Ok(None);
        }
        let permissions = self.room_permissions(room_id).await?;
        if !permissions.can_invite && !permissions.can_kick {
            return Ok(None);
        }
        let members = ListParams {
            room_id: room_id.clone(),
            memberships: vec![MembershipView::Knock],
        }
        .run(self)
        .await?;
        Ok((!members.is_empty()).then(|| JoinRequestRoomView {
            room_id: room_id.clone(),
            members,
            permissions,
        }))
    }
}

async fn run(
    session: &SignedIn,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<MemberSignal>,
    mut requests: Requests,
) {
    let mut sync = session.sync_service().state();
    let mut reload_at = Deadline::default();

    loop {
        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(signal) => requests.signal(signal),
                Err(RecvError::Lagged(_)) => requests.reload_all(session.joined_room_ids()),
                Err(RecvError::Closed) => return,
            },
            state = sync.next() => match state {
                Some(SyncState::Running) => requests.stale.extend(requests.failed.iter().cloned()),
                Some(_) => {}
                None => return,
            },
            () = reload_at.due() => {
                reload_at.clear();
                let stale = std::mem::take(&mut requests.stale);
                for room in session.load_join_requests(stale).await {
                    requests.loaded(room);
                }
                if let Some(requests) = requests.flush() {
                    session.emit_if_current(CoreEvent::JoinRequestsViewChanged {
                        subscription,
                        requests,
                    });
                }
            }
        }
        if !requests.stale.is_empty() {
            reload_at.request(RELOAD_DELAY);
        }
    }
}

#[cfg(test)]
#[path = "join_requests_view_tests.rs"]
mod tests;
