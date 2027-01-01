//! The room member list as a view the core keeps current and pushes to the
//! frontend, so the frontend only applies what it is sent.

use std::collections::HashMap;
use std::time::Duration;

use matrix_sdk::RoomMemberships;
use matrix_sdk::ruma::events::room::power_levels::{RoomPowerLevels, RoomPowerLevelsEventContent};
use matrix_sdk::ruma::{OwnedRoomId, OwnedUserId};
use serde::Serialize;
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::watch;

use crate::nicknames::Nicknames;
use crate::protocol::{
    CoreEvent, MemberListChange, MemberView, MembershipView, RpcError, SubscriptionId,
};
use crate::view_task::{Deadline, RELOAD_DELAY};
use crate::{ResultExt, SignedIn, view};

/// Later changes arrive as `member_list_diff` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeOk {
    pub subscription: SubscriptionId,
    pub members: Vec<MemberView>,
}

/// A just-joined room has no members until sync catches up, so an empty list is retried.
const RETRY_DELAYS: [Duration; 3] = [
    Duration::from_secs(2),
    Duration::from_secs(5),
    Duration::from_secs(15),
];

#[derive(Debug, Clone)]
pub(crate) enum MemberSignal {
    Member {
        room_id: OwnedRoomId,
        /// `None` asks for a full reload.
        member: Option<MemberView>,
    },
    PowerLevels {
        room_id: OwnedRoomId,
    },
    JoinRules {
        room_id: OwnedRoomId,
    },
    PowerLevelSet {
        room_id: OwnedRoomId,
        user_id: OwnedUserId,
        level: i64,
    },
}

impl SignedIn {
    /// Listening starts before the list is read, so a change during the read is
    /// applied on top of it rather than lost.
    pub(crate) async fn subscribe_members(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribeOk, RpcError> {
        let signals = self.signals::<MemberSignal>();
        let nicknames = self.core().nickname_changes();
        let subscription = self.core().allocate_subscription();
        let members = self.list_members(&room_id, &[]).await.unwrap_or_default();

        self.register_view(subscription, |session| {
            let room_id = room_id.clone();
            let members = members.clone();
            async move {
                run(&session, room_id, subscription, signals, nicknames, members).await;
            }
        })?;
        Ok(SubscribeOk {
            subscription,
            members,
        })
    }

    pub(crate) async fn list_members(
        &self,
        room_id: &OwnedRoomId,
        memberships: &[MembershipView],
    ) -> Result<Vec<MemberView>, RpcError> {
        let room = self.room(room_id)?;
        let filter = membership_filter(memberships);
        let members = if self.members_recently_loaded(room_id) {
            self.core()
                .with_open_stores(async || room.members_no_sync(filter).await)
                .await
        } else {
            room.members(filter).await
        }
        .or_failed(self.core(), "room_members")?;
        if room.are_members_synced() {
            self.note_members_loaded(room_id);
        }
        let power_levels = if self
            .core()
            .with_open_stores(async || room.power_levels().await)
            .await
            .is_err()
        {
            let content = self
                .room_state_event_content(
                    room_id.clone(),
                    "m.room.power_levels".to_owned(),
                    String::new(),
                )
                .await
                .ok()
                .flatten()
                .and_then(|content| {
                    serde_json::from_value::<RoomPowerLevelsEventContent>(content).ok()
                });
            let rules = room.clone_info().room_version_rules_or_default();
            content.map(|content| {
                RoomPowerLevels::new(
                    content.into(),
                    &rules.authorization,
                    room.creators().unwrap_or_default(),
                )
            })
        } else {
            None
        };

        let nicknames = self.core().nicknames();
        Ok(members
            .iter()
            .map(|member| {
                let mut member = view::member_view(member, &nicknames);
                if let Some(levels) = &power_levels {
                    member.power_level = view::clamp_power_level(levels.for_user(&member.user_id));
                }
                member
            })
            .collect())
    }
}

async fn run(
    session: &SignedIn,
    room_id: OwnedRoomId,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<MemberSignal>,
    mut nicknames: watch::Receiver<Nicknames>,
    initial: Vec<MemberView>,
) {
    let mut listed = by_user(&initial);
    let mut seen_nicknames = nicknames.borrow_and_update().clone();
    let mut retries = initial.is_empty().then_some(0);
    let mut reload_at = retries.map_or_else(Deadline::default, |_| Deadline::at(RETRY_DELAYS[0]));
    let emit = |changes| {
        session.emit_if_current(CoreEvent::MemberListDiff {
            subscription,
            changes,
        });
    };

    loop {
        let mut reload = false;
        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(MemberSignal::Member { room_id: room, member }) if room == room_id => {
                    if let Some(member) = member {
                        listed.insert(member.user_id.clone(), member.clone());
                        emit(vec![MemberListChange::Upsert { member }]);
                    } else {
                        reload = true;
                    }
                }
                Ok(MemberSignal::PowerLevels { room_id: room }) if room == room_id => {
                    reload = true;
                }
                Ok(MemberSignal::PowerLevelSet { room_id: room, user_id, level })
                    if room == room_id =>
                {
                    if let Some(member) = listed.get_mut(&user_id) {
                        member.power_level = level;
                        emit(vec![MemberListChange::Upsert { member: member.clone() }]);
                    }
                }
                Ok(_) => {}
                Err(RecvError::Lagged(_)) => reload = true,
                Err(RecvError::Closed) => return,
            },
            changed = nicknames.changed() => {
                if changed.is_err() {
                    return;
                }
                let next = nicknames.borrow_and_update().clone();
                let changed = seen_nicknames.changed(&next);
                seen_nicknames = next;
                reload = changed.iter().any(|id| listed.contains_key(id));
            }
            () = reload_at.due() => {
                reload_at.clear();
                let members = match session.list_members(&room_id, &[]).await {
                    Ok(members) => Some(members),
                    Err(error) => {
                        tracing::debug!(?error, "members unavailable");
                        None
                    }
                };
                let settling = retries.is_some();
                if let Some(done) = retries {
                    let attempt = done + 1;
                    let empty = members.as_ref().is_none_or(Vec::is_empty);
                    if let Some(delay) = RETRY_DELAYS.get(attempt).filter(|_| empty) {
                        retries = Some(attempt);
                        reload_at.set(*delay);
                        continue;
                    }
                    retries = None;
                }
                let members = match members {
                    Some(members) => members,
                    None if settling => Vec::new(),
                    None => continue,
                };
                listed = by_user(&members);
                emit(vec![MemberListChange::Reset { members }]);
            }
        }
        if reload {
            reload_at.request(RELOAD_DELAY);
        }
    }
}

fn by_user(members: &[MemberView]) -> HashMap<OwnedUserId, MemberView> {
    members
        .iter()
        .map(|member| (member.user_id.clone(), member.clone()))
        .collect()
}

fn membership_filter(memberships: &[MembershipView]) -> RoomMemberships {
    if memberships.is_empty() {
        return RoomMemberships::JOIN;
    }

    memberships
        .iter()
        .fold(RoomMemberships::empty(), |filter, membership| {
            filter
                | match membership {
                    MembershipView::Join => RoomMemberships::JOIN,
                    MembershipView::Invite => RoomMemberships::INVITE,
                    MembershipView::Knock => RoomMemberships::KNOCK,
                    MembershipView::Leave => RoomMemberships::LEAVE,
                    MembershipView::Ban => RoomMemberships::BAN,
                }
        })
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use matrix_sdk::executor::spawn;
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{OwnedRoomId, room_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use tokio::sync::mpsc::UnboundedReceiver;
    use wiremock::ResponseTemplate;

    use super::*;
    use crate::Core;
    use crate::test_support::raw;

    use crate::protocol::MembershipView;

    const ALICE: &str = "@alice:example.org";
    const BOB: &str = "@bob:example.org";

    fn joined<T>(user_id: &str, name: &str) -> Raw<T> {
        raw(&json!({
            "type": "m.room.member",
            "state_key": user_id,
            "sender": user_id,
            "event_id": format!("$join{user_id}"),
            "room_id": "!room:example.org",
            "origin_server_ts": 1,
            "content": { "membership": "join", "displayname": name },
        }))
    }

    fn view(user_id: &str, name: &str) -> MemberView {
        MemberView {
            user_id: user_id.parse().unwrap(),
            display_name: Some(name.to_owned()),
            avatar_url: None,
            real_name: Some(name.to_owned()),
            real_avatar_url: None,
            power_level: 0,
            membership: MembershipView::Join,
            member_ts: None,
            kicked: false,
            service: false,
        }
    }

    struct Fixture {
        server: MatrixMockServer,
        room_id: OwnedRoomId,
        session: SignedIn,
        events: UnboundedReceiver<CoreEvent>,
        _core: std::sync::Arc<Core>,
    }

    async fn fixture() -> Fixture {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org").to_owned();
        let client = server.client_builder().build().await;
        let (core, events) = crate::test_support::signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        server
            .sync_room(&client, JoinedRoomBuilder::new(&room_id))
            .await;
        Fixture {
            server,
            room_id,
            session,
            events,
            _core: core,
        }
    }

    async fn next_changes(
        events: &mut UnboundedReceiver<CoreEvent>,
        subscription: SubscriptionId,
    ) -> Vec<MemberListChange> {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                match events.recv().await.expect("core events closed") {
                    CoreEvent::MemberListDiff {
                        subscription: id,
                        changes,
                    } if id == subscription => return changes,
                    _ => {}
                }
            }
        })
        .await
        .expect("no member list diff")
    }

    fn names(members: &[MemberView]) -> Vec<&str> {
        let mut names: Vec<_> = members.iter().map(|m| m.user_id.as_str()).collect();
        names.sort_unstable();
        names
    }

    #[tokio::test]
    async fn subscribing_returns_the_current_members() {
        let f = fixture().await;
        f.server
            .mock_get_members()
            .ok(vec![joined(ALICE, "Alice"), joined(BOB, "Bob")])
            .mount()
            .await;

        let opened = f
            .session
            .subscribe_members(f.room_id.clone())
            .await
            .unwrap();

        assert_eq!(names(&opened.members), [ALICE, BOB]);
    }

    #[tokio::test]
    async fn a_member_change_is_pushed_as_an_upsert() {
        let mut f = fixture().await;
        f.server
            .mock_get_members()
            .ok(vec![joined(ALICE, "Alice")])
            .mount()
            .await;
        let opened = f
            .session
            .subscribe_members(f.room_id.clone())
            .await
            .unwrap();

        f.session.signal(MemberSignal::Member {
            room_id: f.room_id.clone(),
            member: Some(view(BOB, "Bob")),
        });

        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            changes.as_slice(),
            [MemberListChange::Upsert { member }] if member.user_id.as_str() == BOB
        ));
    }

    #[tokio::test]
    async fn a_burst_of_reload_requests_pushes_one_reset() {
        let mut f = fixture().await;
        f.server
            .mock_get_members()
            .ok(vec![joined(ALICE, "Alice")])
            .up_to_n_times(1)
            .mount()
            .await;
        let opened = f
            .session
            .subscribe_members(f.room_id.clone())
            .await
            .unwrap();
        f.server
            .mock_get_members()
            .ok(vec![joined(ALICE, "Alice"), joined(BOB, "Bob")])
            .mount()
            .await;
        f.session.forget_members_loaded(&f.room_id);
        f.session
            .client()
            .get_room(&f.room_id)
            .unwrap()
            .mark_members_missing();

        for _ in 0..3 {
            f.session.signal(MemberSignal::Member {
                room_id: f.room_id.clone(),
                member: None,
            });
        }

        let changes = next_changes(&mut f.events, opened.subscription).await;
        let [MemberListChange::Reset { members }] = changes.as_slice() else {
            panic!("expected one reset, got {changes:?}");
        };
        assert_eq!(names(members), [ALICE, BOB]);
        tokio::time::sleep(RELOAD_DELAY * 2).await;
        assert!(
            std::iter::from_fn(|| f.events.try_recv().ok())
                .all(|event| !matches!(event, CoreEvent::MemberListDiff { .. }))
        );
    }

    #[tokio::test]
    async fn a_change_while_the_list_is_read_is_not_lost() {
        let mut f = fixture().await;
        f.server
            .mock_get_members()
            .respond_with(
                ResponseTemplate::new(200)
                    .set_delay(Duration::from_millis(400))
                    .set_body_json(json!({ "chunk": [joined::<()>(ALICE, "Alice")] })),
            )
            .mount()
            .await;

        let subscribing = spawn({
            let session = f.session.clone();
            let room_id = f.room_id.clone();
            async move { session.subscribe_members(room_id).await.unwrap() }
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        f.session.signal(MemberSignal::Member {
            room_id: f.room_id.clone(),
            member: Some(view(BOB, "Bob")),
        });
        let opened = subscribing.await.unwrap();

        assert_eq!(names(&opened.members), [ALICE]);
        let changes = next_changes(&mut f.events, opened.subscription).await;
        assert!(matches!(
            changes.as_slice(),
            [MemberListChange::Upsert { member }] if member.user_id.as_str() == BOB
        ));
    }

    #[tokio::test]
    async fn an_empty_list_is_retried_until_members_arrive() {
        let mut f = fixture().await;
        f.server.mock_get_members().ok(Vec::new()).mount().await;
        let opened = f
            .session
            .subscribe_members(f.room_id.clone())
            .await
            .unwrap();
        assert_eq!(opened.members, []);

        let client = f.session.client().clone();
        f.server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(&f.room_id).add_state_event(joined(ALICE, "Alice")),
            )
            .await;

        let changes = next_changes(&mut f.events, opened.subscription).await;
        let [MemberListChange::Reset { members }] = changes.as_slice() else {
            panic!("expected a reset, got {changes:?}");
        };
        assert_eq!(names(members), [ALICE]);
    }
}
