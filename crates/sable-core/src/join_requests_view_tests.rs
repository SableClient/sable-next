use matrix_sdk::ruma::events::room::member::{MembershipState, RoomMemberEvent};
use matrix_sdk::ruma::room_id;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk_test::{JoinedRoomBuilder, event_factory::EventFactory};
use serde_json::json;
use wiremock::matchers::{method, path_regex};
use wiremock::{Mock, ResponseTemplate};

use super::*;
use crate::protocol::{MemberView, RoomPermissionsView};
use crate::test_support::{next_event, signed_in_core};

const ME: &str = "@me:example.org";
const ALICE: &str = "@alice:example.org";
const BOB: &str = "@bob:example.org";

fn room(name: &str) -> OwnedRoomId {
    OwnedRoomId::try_from(format!("!{name}:example.org")).unwrap()
}

fn member(user_id: &str, membership: MembershipView) -> MemberView {
    MemberView {
        user_id: user_id.parse().unwrap(),
        display_name: None,
        avatar_url: None,
        real_name: None,
        real_avatar_url: None,
        power_level: 0,
        membership,
        member_ts: None,
        kicked: false,
        service: false,
    }
}

fn asked(name: &str, users: &[&str]) -> Loaded {
    let requests = JoinRequestRoomView {
        room_id: room(name),
        members: users
            .iter()
            .map(|user| member(user, MembershipView::Knock))
            .collect(),
        permissions: RoomPermissionsView {
            own_power_level: 100,
            can_post: true,
            can_react: true,
            can_redact_own: true,
            can_redact_others: true,
            can_invite: true,
            can_kick: true,
            can_ban: true,
            can_pin: true,
            can_change_join_rule: true,
            can_change_power_levels: true,
            can_manage_children: true,
        },
    };
    (room(name), Ok(Some(requests)))
}

fn requests() -> Requests {
    Requests::new(ME.parse().unwrap())
}

#[test]
fn only_changes_that_can_alter_the_requests_reload_their_room() {
    let mut requests = requests();
    requests.loaded(asked("a", &[ALICE]));
    let mut reloads = |signal| {
        requests.signal(signal);
        !std::mem::take(&mut requests.stale).is_empty()
    };
    let mut changed = |user, membership| {
        reloads(MemberSignal::Member {
            room_id: room("a"),
            member: Some(member(user, membership)),
        })
    };

    assert!(!changed(BOB, MembershipView::Join));
    assert!(changed(BOB, MembershipView::Knock));
    assert!(changed(ALICE, MembershipView::Leave));
    assert!(changed(ME, MembershipView::Join));
    assert!(reloads(MemberSignal::JoinRules { room_id: room("b") }));
    assert!(reloads(MemberSignal::PowerLevels { room_id: room("b") }));
}

#[test]
fn reading_everything_again_includes_rooms_that_were_left() {
    let mut requests = requests();
    requests.loaded(asked("listed", &[ALICE]));
    requests.loaded((room("failed"), Err(RpcCode::Unavailable.into())));

    requests.reload_all(BTreeSet::from([room("joined")]));

    assert_eq!(
        requests.stale,
        BTreeSet::from([room("failed"), room("joined"), room("listed")])
    );
}

#[test]
fn a_room_that_fails_keeps_its_requests_and_is_reported_until_it_loads() {
    let mut requests = requests();
    requests.loaded(asked("a", &[ALICE]));
    assert_eq!(requests.flush().unwrap().rooms.len(), 1);
    assert!(requests.flush().is_none());

    requests.loaded((room("a"), Err(RpcCode::Unavailable.into())));
    let view = requests.flush().unwrap();
    assert!(view.failed && view.rooms.len() == 1);

    requests.loaded((room("a"), Ok(None)));
    assert_eq!(requests.flush(), Some(JoinRequestsView::default()));
}

#[tokio::test]
async fn a_knock_that_syncs_is_pushed_and_other_rooms_are_not_read_again() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let me = client.user_id().unwrap().to_owned();
    let (asked, quiet) = (
        room_id!("!asked:example.org"),
        room_id!("!quiet:example.org"),
    );
    let factory = |room_id| EventFactory::new().room(room_id).sender(&me);
    for room_id in [asked, quiet] {
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_state_event(factory(room_id).member(&me))
                    .add_state_event(factory(room_id).create(&me, "10".try_into().unwrap()))
                    .add_state_event(
                        Raw::new(&json!({
                            "type": "m.room.join_rules", "state_key": "", "sender": me,
                            "event_id": "$rules", "origin_server_ts": 1,
                            "content": {"join_rule": "knock"}
                        }))
                        .unwrap()
                        .cast_unchecked(),
                    ),
            )
            .await;
    }
    let own = [factory(asked).member(&me).into_raw::<RoomMemberEvent>()];
    Mock::given(method("GET"))
        .and(path_regex("/rooms/.*quiet.*/members$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "chunk": own })))
        .expect(1)
        .mount(server.server())
        .await;
    let before = Mock::given(method("GET"))
        .and(path_regex("/rooms/.*asked.*/members$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "chunk": own })))
        .mount_as_scoped(server.server())
        .await;
    let (core, mut events) = signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.watch_profile_changes();
    let opened = session.subscribe_join_requests().await.unwrap();
    assert_eq!(opened.requests, JoinRequestsView::default());

    drop(before);
    let alice: OwnedUserId = ALICE.parse().unwrap();
    let knock = || {
        EventFactory::new()
            .room(asked)
            .sender(&alice)
            .member(&alice)
            .membership(MembershipState::Knock)
    };
    Mock::given(method("GET"))
        .and(path_regex("/rooms/.*asked.*/members$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chunk": [own[0].clone(), knock().into_raw::<RoomMemberEvent>()]
        })))
        .mount(server.server())
        .await;
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(asked).add_timeline_event(knock()),
        )
        .await;

    let requests = next_event(&mut events, |event| match event {
        CoreEvent::JoinRequestsViewChanged { requests, .. } => Some(requests),
        _ => None,
    })
    .await;
    assert_eq!(requests.rooms.len(), 1);
    assert_eq!(requests.rooms[0].room_id, asked);
    assert_eq!(requests.rooms[0].members[0].user_id, alice);
}
