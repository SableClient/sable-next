//! The pending knocks this account can answer as a view the core keeps current and
//! pushes to the frontend.

use std::collections::{BTreeMap, BTreeSet};

use futures_util::StreamExt;
use futures_util::stream;
use matrix_sdk::ruma::events::room::join_rules::JoinRule;
use matrix_sdk::ruma::{OwnedRoomId, OwnedUserId, UserId};
use serde::Serialize;

use crate::SignedIn;
use crate::member_view::MemberSignal;
use crate::protocol::{
    CoreEvent, JoinRequestRoomView, JoinRequestsView, MembershipView, RpcCode, RpcError,
    SubscriptionId,
};
use crate::view_task::{Change, Next, View, try_load};

/// Later changes arrive as `join_requests_view_changed` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeJoinRequestsOk {
    pub subscription: SubscriptionId,
    pub requests: JoinRequestsView,
}

const LOAD_CONCURRENCY: usize = 4;

pub(crate) const JOIN_RULES_EVENT: &str = "m.room.join_rules";

type Loaded = (OwnedRoomId, Result<Option<JoinRequestRoomView>, RpcError>);

struct Requests {
    user: OwnedUserId,
    rooms: BTreeMap<OwnedRoomId, JoinRequestRoomView>,
    failed: BTreeSet<OwnedRoomId>,
    stale: BTreeSet<OwnedRoomId>,
    all_stale: bool,
}

impl Requests {
    const fn new(user: OwnedUserId) -> Self {
        Self {
            user,
            rooms: BTreeMap::new(),
            failed: BTreeSet::new(),
            stale: BTreeSet::new(),
            all_stale: true,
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
}

impl View for Requests {
    type Signal = MemberSignal;
    type Shown = JoinRequestsView;

    fn change(&mut self, change: Change<MemberSignal>) -> Next {
        match change {
            Change::Signal(signal) => self.signal(signal),
            Change::Missed => self.all_stale = true,
            Change::Online => self.stale.extend(self.failed.iter().cloned()),
        }
        if self.all_stale || !self.stale.is_empty() {
            Next::Load
        } else {
            Next::Keep
        }
    }

    async fn load(&mut self, session: &SignedIn) -> Result<(), RpcError> {
        if std::mem::take(&mut self.all_stale) {
            self.reload_all(session.joined_room_ids());
        }
        let stale = std::mem::take(&mut self.stale);
        for room in session.load_join_requests(stale).await {
            self.loaded(room);
        }
        if self.failed.is_empty() {
            Ok(())
        } else {
            Err(RpcCode::Unavailable.into())
        }
    }

    fn shown(&self) -> JoinRequestsView {
        JoinRequestsView {
            rooms: self.rooms.values().cloned().collect(),
            failed: !self.failed.is_empty(),
        }
    }

    fn event(subscription: SubscriptionId, requests: JoinRequestsView) -> CoreEvent {
        CoreEvent::JoinRequestsViewChanged {
            subscription,
            requests,
        }
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_join_requests(
        &self,
    ) -> Result<SubscribeJoinRequestsOk, RpcError> {
        let signals = self.signals::<MemberSignal>();
        let user = self
            .client()
            .user_id()
            .map(ToOwned::to_owned)
            .ok_or(RpcCode::NotLoggedIn)?;
        let mut view = Requests::new(user);
        let failed = !try_load(&mut view, self).await;
        let (subscription, requests) = self.follow_view(signals, view, failed)?;
        Ok(SubscribeJoinRequestsOk {
            subscription,
            requests,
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
        let members = self.list_members(room_id, &[MembershipView::Knock]).await?;
        Ok((!members.is_empty()).then(|| JoinRequestRoomView {
            room_id: room_id.clone(),
            members,
            permissions,
        }))
    }
}

#[cfg(test)]
#[path = "join_requests_view_tests.rs"]
mod tests;
