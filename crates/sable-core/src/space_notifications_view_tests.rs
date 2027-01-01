use std::time::Duration;

use matrix_sdk::ruma::owned_room_id;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use sable_model::space_graph::{SpaceGraph, SpaceNode};
use sable_model::spaces::SpaceChildEdge;
use serde_json::json;
use wiremock::matchers::{method, path_regex};
use wiremock::{Mock, ResponseTemplate};

use super::*;
use crate::test_support::{get_match, next_event, signed_in_core};
use NotificationModeView::{All, Mentions, Mute};

const MODES_PATH: &str = "/account_data/moe.sable.space_notifications$";

fn id(name: &str) -> OwnedRoomId {
    OwnedRoomId::try_from(format!("!{name}:example.org")).unwrap()
}

/// Rooms as `(name, rule, children)`. One with children is a space.
fn listed(rooms: &[(&str, Option<NotificationModeView>, &[&str])]) -> ListedRooms {
    let rooms: Vec<_> = rooms
        .iter()
        .map(|(name, rule, children)| {
            let children: Vec<_> = children
                .iter()
                .map(|child| SpaceChildEdge {
                    room_id: id(child).to_string(),
                    via: Vec::new(),
                    order: None,
                    origin_server_ts: 0,
                    suggested: false,
                    private: false,
                })
                .collect();
            let room = ListedRoom {
                room_id: id(name),
                is_space: !children.is_empty(),
                rule: *rule,
            };
            (room, children)
        })
        .collect();
    let nodes = rooms
        .iter()
        .map(|(room, children)| SpaceNode {
            room_id: room.room_id.as_str(),
            display_name: "",
            is_space: room.is_space,
            joined: true,
            tombstoned: false,
            children,
        })
        .collect();
    let spaces = Arc::new(SpaceGraph::new(nodes).room_spaces());
    ListedRooms {
        rooms: rooms.into_iter().map(|(room, _)| room).collect(),
        spaces,
    }
}

fn modes(entries: &[(&str, NotificationModeView)]) -> SpaceNotifications {
    SpaceNotifications {
        modes: room_modes(entries),
        ..SpaceNotifications::default()
    }
}

fn room_modes(entries: &[(&str, NotificationModeView)]) -> RoomModes {
    entries
        .iter()
        .map(|(name, mode)| (id(name), *mode))
        .collect()
}

#[test]
fn a_room_takes_the_mode_of_its_nearest_space_that_sets_one() {
    let rooms = listed(&[
        ("root", None, &["sub", "top"]),
        ("sub", None, &["deep", "root"]),
        ("other", None, &["top"]),
        ("top", None, &[]),
        ("deep", None, &[]),
        ("alone", None, &[]),
    ]);

    assert_eq!(
        rooms.space_modes(&modes(&[("root", Mute), ("sub", All), ("other", Mentions)])),
        room_modes(&[
            ("root", Mute),
            ("sub", All),
            ("other", Mentions),
            ("top", Mute),
            ("deep", All),
        ])
    );
    assert_eq!(
        rooms.space_modes(&modes(&[("root", Mute)])),
        room_modes(&[("root", Mute), ("sub", Mute), ("top", Mute), ("deep", Mute)])
    );
}

#[test]
fn only_rooms_without_a_rule_that_are_not_exempt_are_left_to_set() {
    let rooms = listed(&[
        ("space", Some(Mute), &["new", "own", "exempt"]),
        ("new", None, &[]),
        ("own", Some(All), &[]),
        ("exempt", None, &[]),
    ]);
    let mut stored = modes(&[("space", Mute)]);
    stored.exempt.insert(id("exempt"));

    let mut tried = RoomModes::new();
    assert_eq!(rooms.writes(&stored, &mut tried), [(id("new"), Some(Mute))]);
    assert_eq!(rooms.writes(&stored, &mut tried), []);
    assert_eq!(
        rooms.space_modes(&stored).get(&id("exempt")),
        Some(&Mute),
        "an exempt room can still see what its space sets"
    );
}

#[test]
fn a_mode_undone_before_its_writes_show_is_taken_back() {
    for shown in [None, Some(Mute)] {
        let rooms = listed(&[
            ("space", None, &["room", "own"]),
            ("room", shown, &[]),
            ("own", Some(All), &[]),
        ]);
        let mut tried = room_modes(&[("room", Mute), ("own", Mute)]);

        assert_eq!(rooms.writes(&modes(&[]), &mut tried), [(id("room"), None)]);
        assert_eq!(rooms.writes(&modes(&[]), &mut tried), []);
    }
}

#[test]
fn a_new_space_mode_moves_the_rooms_that_carried_the_old_one() {
    let rooms = listed(&[
        ("space", None, &["following", "own", "unset"]),
        ("following", Some(All), &[]),
        ("own", Some(Mentions), &[]),
        ("unset", None, &[]),
    ]);
    let all = modes(&[("space", All)]);
    let mute = modes(&[("space", Mute)]);

    assert_eq!(
        rooms.change(&id("space"), &all, &mute),
        SpaceModeChange {
            writes: vec![(id("space"), Some(Mute)), (id("following"), Some(Mute))],
            rooms: 2,
        }
    );
    assert_eq!(
        rooms.change(&id("space"), &all, &modes(&[])),
        SpaceModeChange {
            writes: vec![(id("following"), None)],
            rooms: 2,
        }
    );
}

#[tokio::test]
async fn a_mode_from_another_device_is_pushed_and_given_to_the_rooms_once() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, mut events) = signed_in_core(&server, client).await;
    let session = core.signed_in().unwrap();
    session.publish_listed_rooms(listed(&[
        ("space", Some(Mute), &["room"]),
        ("room", None, &[]),
    ]));
    let nothing = Mock::given(method("GET"))
        .and(path_regex(MODES_PATH))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .mount_as_scoped(server.server())
        .await;
    let rejected = Mock::given(method("PUT"))
        .and(path_regex("/pushrules/global/override/"))
        .respond_with(ResponseTemplate::new(403).set_body_json(json!({
            "errcode": "M_FORBIDDEN", "error": "no",
        })))
        .mount_as_scoped(server.server())
        .await;
    let opened = session.subscribe_space_notifications().await.unwrap();
    assert_eq!(opened.notifications.rooms, []);

    drop(nothing);
    get_match(&server, MODES_PATH)
        .json(json!({ "spaces": { "!space:example.org": "mute" } }))
        .await;
    session.signal(SpaceNotificationSignal::Changed);

    let pushed = next_event(&mut events, |event| match event {
        CoreEvent::SpaceNotificationsViewChanged { notifications, .. } => Some(notifications),
        _ => None,
    })
    .await;
    assert_eq!(
        pushed.spaces,
        [SpaceNotificationView {
            space_id: owned_room_id!("!space:example.org"),
            mode: Mute,
        }]
    );

    tokio::time::timeout(Duration::from_secs(10), async {
        while rejected.received_requests().await.is_empty() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the room was not given its space's mode");
    session.publish_listed_rooms(listed(&[
        ("space", Some(Mute), &["room"]),
        ("room", None, &[]),
        ("another", None, &[]),
    ]));
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(rejected.received_requests().await.len(), 1);
}

#[tokio::test]
async fn a_mode_removed_on_another_device_is_not_given_back_to_the_rooms() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, mut events) = signed_in_core(&server, client).await;
    let session = core.signed_in().unwrap();
    session.publish_listed_rooms(listed(&[
        ("space", Some(Mute), &["room"]),
        ("room", Some(Mute), &[]),
    ]));
    let muted = Mock::given(method("GET"))
        .and(path_regex(MODES_PATH))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({ "spaces": { "!space:example.org": "mute" } })),
        )
        .mount_as_scoped(server.server())
        .await;
    let written = Mock::given(method("PUT"))
        .and(path_regex("/pushrules/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .mount_as_scoped(server.server())
        .await;
    session.subscribe_space_notifications().await.unwrap();

    drop(muted);
    get_match(&server, MODES_PATH).json(json!({})).await;
    session.signal(SpaceNotificationSignal::Changed);
    tokio::time::sleep(Duration::from_millis(50)).await;
    session.publish_listed_rooms(listed(&[("space", None, &["room"]), ("room", None, &[])]));

    next_event(&mut events, |event| match event {
        CoreEvent::SpaceNotificationsViewChanged { notifications, .. } => {
            notifications.spaces.is_empty().then_some(())
        }
        _ => None,
    })
    .await;
    assert_eq!(written.received_requests().await.len(), 0);
}

#[tokio::test]
async fn modes_that_failed_to_load_are_read_again() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, mut events) = signed_in_core(&server, client).await;
    let session = core.signed_in().unwrap();
    session.publish_listed_rooms(listed(&[("space", None, &[])]));
    let down = Mock::given(method("GET"))
        .and(path_regex(MODES_PATH))
        .respond_with(ResponseTemplate::new(502))
        .mount_as_scoped(server.server())
        .await;
    session.subscribe_space_notifications().await.unwrap();

    drop(down);
    get_match(&server, MODES_PATH)
        .json(json!({ "spaces": { "!space:example.org": "mute" } }))
        .await;
    next_event(&mut events, |event| match event {
        CoreEvent::SpaceNotificationsViewChanged { notifications, .. } => {
            (!notifications.spaces.is_empty()).then_some(())
        }
        _ => None,
    })
    .await;
}
