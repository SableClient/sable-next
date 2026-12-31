use matrix_sdk::ruma::{owned_room_id, owned_user_id};
use matrix_sdk::test_utils::mocks::MatrixMockServer;

use super::{Discovered, discover, select_mode};
use crate::calls::runtime::tests::member;
use crate::protocol::{CallMode, CallModeReason, CallSessionId};

#[expect(
    clippy::too_many_lines,
    reason = "one sequential flow kept in a single function"
)]
async fn discover_with_peers(
    mode: CallMode,
    peers: &[(u64, &str)],
    own_transport: Option<&str>,
    configured: Option<&str>,
) -> Discovered {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4354", mode == CallMode::Matrix2)
        .with_feature("org.matrix.msc4143.stable", mode == CallMode::Matrix2)
        .ok()
        .mount()
        .await;
    let client = server
        .client_builder()
        .no_server_versions()
        .on_builder(|builder| builder.disable_well_known_lookup(true))
        .build()
        .await;
    let room_id = owned_room_id!("!call:example.org");
    let now = crate::now_ms();
    let mut builder = JoinedRoomBuilder::new(&room_id);
    let mut sticky_events = Vec::new();
    for (age, service) in peers {
        let mut peer = member(mode, now - age, &[service]);
        peer.user_id = owned_user_id!("@peer:example.org");
        peer.device_id = Some(format!("DEVICE{age}").into());
        let member_id = format!("peer-{age}");
        peer.member_id = Some(member_id);
        let mut event = json!({
            "type": if mode == CallMode::Matrix2 {
                crate::calls::membership::MEMBER_EVENT_TYPE
            } else {
                "org.matrix.msc3401.call.member"
            },
            "event_id": format!("$peer-{age}"), "sender": peer.user_id,
            "origin_server_ts": peer.created_ts,
            "content": serde_json::to_value(crate::calls::content::content_at(&room_id, &peer, None, now)).unwrap(),
        });
        if mode == CallMode::Matrix2 {
            event["msc4354_sticky"] = json!({"duration_ms": 3_600_000});
            sticky_events.push(event);
        } else {
            event["state_key"] =
                format!("_{}_{}_m.call", peer.user_id, peer.own_device_id()).into();
            builder = builder.add_state_event(
                Raw::new(&event)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            );
        }
    }
    if mode == CallMode::Matrix2 {
        builder = builder.add_state_event(
            Raw::new(&json!({
                "type": "m.rtc.slot", "state_key": "m.call#room",
                "event_id": "$slot", "sender": "@peer:example.org", "origin_server_ts": now,
                "content": crate::calls::OpenSlot::new(false),
            }))
            .unwrap()
            .cast_unchecked::<AnySyncStateEvent>(),
        );
    }
    server.mock_room_state_encryption().plain().mount().await;
    let room = server.sync_room(&client, builder).await;
    if mode == CallMode::Matrix2 {
        Mock::given(method("POST"))
            .and(path_regex(".*sync.*"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "pos": "p1",
                "extensions": {"org.matrix.msc4354.sticky_events": {
                    "next_batch": "s1", "rooms": {room_id.as_str(): {"events": sticky_events}}
                }}
            })))
            .expect(1)
            .mount(server.server())
            .await;
    }
    let transports: Vec<_> = own_transport
        .iter()
        .map(|url| json!({"type": "m.livekit", "url": url}))
        .collect();
    Mock::given(method("GET"))
        .and(path_regex(".*rtc/transports"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"rtc_transports": transports})),
        )
        .mount(server.server())
        .await;
    let core = crate::test_support::session_for(&server, client.clone()).await;
    let discovered = discover(
        &core,
        &room,
        CallSessionId(1),
        configured.map(str::to_owned),
        peers.is_empty().then_some(mode),
    )
    .await
    .unwrap();
    assert_eq!(discovered.own.mode, mode);
    discovered
}

const PEERS: [(u64, &str); 2] = [
    (1_000, "https://later.example.org"),
    (2_000, "https://oldest.example.org"),
];
const SFU_PEERS: [(u64, &str); 2] = [
    (1_000, "wss://later.example.org"),
    (2_000, "wss://oldest.example.org"),
];

#[tokio::test]
async fn joining_an_existing_legacy_call_uses_the_oldest_focus() {
    let own = discover_with_peers(
        CallMode::Compatibility,
        &PEERS,
        None,
        Some("https://own.example.org"),
    )
    .await
    .own;
    assert_eq!(own.foci, ["https://oldest.example.org"]);
}

#[tokio::test]
async fn joining_a_legacy_call_without_a_focus_uses_the_configured_fallback() {
    let own = discover_with_peers(
        CallMode::Compatibility,
        &[],
        None,
        Some("https://own.example.org"),
    )
    .await
    .own;
    assert_eq!(own.foci, ["https://own.example.org"]);
}

#[tokio::test]
async fn a_matrix2_join_publishes_on_our_homeserver_before_another_ones() {
    let own = discover_with_peers(
        CallMode::Matrix2,
        &SFU_PEERS,
        Some("wss://own.example.org"),
        None,
    )
    .await
    .own;
    assert_eq!(own.foci, ["wss://own.example.org"]);
    assert_eq!(own.slot, "m.call#room");
    assert_eq!(own.focus_servers, std::collections::HashMap::new());

    let own = discover_with_peers(CallMode::Matrix2, &SFU_PEERS, None, None)
        .await
        .own;
    assert_eq!(own.foci, ["wss://oldest.example.org"]);
    assert_eq!(
        own.focus_servers["wss://oldest.example.org"].as_str(),
        "example.org"
    );
}

#[tokio::test]
async fn every_matrix2_join_has_a_fresh_member_id() {
    let mut ids = std::collections::HashSet::new();
    for _ in 0..2 {
        let own = discover_with_peers(CallMode::Matrix2, &[], Some("wss://own.example.org"), None)
            .await
            .own;
        let id = own.member_id.unwrap();
        assert_eq!(
            own.identity,
            crate::calls::membership::hashed_identity(&own.user_id, &id)
        );
        assert_eq!(own.slot, "m.call#ROOM");
        ids.insert(id);
    }
    assert_eq!(ids.len(), 2);
}

async fn discover_fresh_call(own_level: i8, slot: Option<serde_json::Value>) -> CallMode {
    discover_call(own_level, slot, Vec::new(), serde_json::json!([])).await
}

async fn discover_call(
    own_level: i8,
    slot: Option<serde_json::Value>,
    state: Vec<serde_json::Value>,
    sticky: serde_json::Value,
) -> CallMode {
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4354", true)
        .with_feature("org.matrix.msc4143.stable", true)
        .ok()
        .mount()
        .await;
    let client = server
        .client_builder()
        .no_server_versions()
        .on_builder(|builder| builder.disable_well_known_lookup(true))
        .build()
        .await;
    server.mock_room_state_encryption().plain().mount().await;
    let own = client.user_id().unwrap().to_owned();
    let room_id = owned_room_id!("!call:example.org");
    let mut events = vec![
        json!({
            "type": "m.room.create", "state_key": "", "event_id": "$create",
            "origin_server_ts": 1, "sender": own, "content": {"room_version": "10"},
        }),
        json!({
            "type": "m.room.power_levels", "state_key": "", "event_id": "$power",
            "origin_server_ts": 1, "sender": own,
            "content": {
                "users": {own.as_str(): own_level},
                "events": {"org.matrix.msc3401.call.member": 101},
            },
        }),
    ];
    events.extend(slot.map(|slot| {
        json!({
            "type": "org.matrix.msc4143.rtc.slot", "state_key": "m.call#ROOM",
            "event_id": "$slot", "origin_server_ts": 1, "sender": own, "content": slot,
        })
    }));
    events.extend(state);
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            let room = events
                .iter()
                .fold(JoinedRoomBuilder::new(&room_id), |room, event| {
                    room.add_state_event(Raw::new(event).unwrap().cast_unchecked())
                });
            builder.add_joined_room(room);
        })
        .await;
    let room = client.get_room(&room_id).unwrap();
    Mock::given(method("GET"))
        .and(path_regex(".*/state/.*rtc.slot/.*"))
        .respond_with(ResponseTemplate::new(404).set_body_json(json!({
            "errcode": "M_NOT_FOUND", "error": "not found"
        })))
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex(".*rtc/transports"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "rtc_transports": [{"type": "m.livekit", "url": "wss://sfu.example.org"}]
        })))
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path_regex(".*sync.*"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "pos": "p1",
            "extensions": {"org.matrix.msc4354.sticky_events": {
                "next_batch": "s1", "rooms": {room_id.as_str(): {"events": sticky}}
            }}
        })))
        .mount(server.server())
        .await;
    let core = crate::test_support::session_for(&server, client).await;

    let discovered = discover(
        &core,
        &room,
        CallSessionId(1),
        Some("https://own.example.org".to_owned()),
        None,
    )
    .await
    .unwrap();
    discovered.own.mode
}

#[tokio::test]
async fn a_member_in_the_specified_slot_does_not_hide_a_running_legacy_call() {
    use serde_json::json;

    let now = crate::now_ms();
    let room_id = owned_room_id!("!call:example.org");
    let mut peer = member(CallMode::Compatibility, now, &["https://sfu.example.org"]);
    peer.user_id = owned_user_id!("@legacy:example.org");
    let slot = json!({
        "type": "m.rtc.slot", "state_key": "m.call#room", "event_id": "$specified",
        "origin_server_ts": 1, "sender": "@legacy:example.org",
        "content": crate::calls::OpenSlot::new(false),
    });
    let legacy = json!({
        "type": "org.matrix.msc3401.call.member", "event_id": "$legacy",
        "sender": peer.user_id, "origin_server_ts": now,
        "state_key": format!("_{}_{}_m.call", peer.user_id, peer.own_device_id()),
        "content": crate::calls::content::content_at(&room_id, &peer, None, now),
    });
    let sticky = json!([{
        "type": "m.rtc.member", "event_id": "$left-over", "sender": "@gone:example.org",
        "origin_server_ts": now, "msc4354_sticky": {"duration_ms": 3_600_000},
        "content": {"sticky_key": "gone", "slot_id": "m.call#room",
            "application": {"type": "m.call"}, "member": {"id": "gone", "membership": "join"},
            "transports": {"published": [{"type": "m.livekit", "url": "wss://sfu.example.org"}]}}
    }]);

    assert_eq!(
        discover_call(101, None, vec![slot.clone()], sticky.clone()).await,
        CallMode::Matrix2
    );
    assert_eq!(
        discover_call(101, None, vec![slot, legacy], sticky).await,
        CallMode::Compatibility
    );
}

#[tokio::test]
async fn without_legacy_permission_a_call_uses_matrix2_unless_its_slot_is_closed_for_us() {
    use serde_json::json;

    let open = json!({"status": "open", "application": {"type": "m.call"}});
    for (level, slot, expected) in [
        (100, None, CallMode::Matrix2),
        (0, None, CallMode::Matrix2),
        (0, Some(open), CallMode::Matrix2),
        (
            0,
            Some(json!({"status": "closed"})),
            CallMode::Compatibility,
        ),
        (100, Some(json!({"status": "closed"})), CallMode::Matrix2),
    ] {
        assert_eq!(
            discover_fresh_call(level, slot.clone()).await,
            expected,
            "{level} {slot:?}"
        );
    }
}

#[tokio::test]
async fn a_requested_matrix2_join_does_not_need_the_sticky_sync() {
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4354", true)
        .with_feature("org.matrix.msc4143.stable", true)
        .ok()
        .mount()
        .await;
    let client = server
        .client_builder()
        .no_server_versions()
        .on_builder(|builder| builder.disable_well_known_lookup(true))
        .build()
        .await;
    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_joined_room(&client, &owned_room_id!("!call:example.org"))
        .await;
    Mock::given(method("POST"))
        .and(path_regex(".*sync.*"))
        .respond_with(ResponseTemplate::new(500))
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex(".*rtc/transports"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "rtc_transports": [{"type": "m.livekit", "url": "wss://sfu.example.org"}]
        })))
        .mount(server.server())
        .await;
    let core = crate::test_support::session_for(&server, client).await;

    let discovered = discover(
        &core,
        &room,
        CallSessionId(1),
        Some("https://own.example.org".to_owned()),
        Some(CallMode::Matrix2),
    )
    .await
    .unwrap();

    assert_eq!(discovered.own.mode, CallMode::Matrix2);
    assert!(discovered.sticky_sync.is_none());
}

#[test]
fn auto_starts_in_compatibility_and_follows_the_people_in_the_call() {
    use CallMode::{Compatibility, Matrix2};
    use CallModeReason::{Fresh, LegacyPeer, Requested, StickyOnly, StickyPeer};

    for (requested, peers, available, can_send_legacy, expected) in [
        (None, &[][..], true, true, (Compatibility, Fresh)),
        (None, &[], false, true, (Compatibility, Fresh)),
        (None, &[], true, false, (Matrix2, StickyOnly)),
        (None, &[Matrix2], true, true, (Matrix2, StickyPeer)),
        (
            None,
            &[Compatibility],
            true,
            true,
            (Compatibility, LegacyPeer),
        ),
        (
            None,
            &[Compatibility, Matrix2],
            true,
            true,
            (Compatibility, LegacyPeer),
        ),
        (None, &[Matrix2], false, true, (Compatibility, Fresh)),
        (None, &[Compatibility], true, false, (Matrix2, StickyOnly)),
        (
            Some(Matrix2),
            &[Compatibility],
            true,
            true,
            (Matrix2, Requested),
        ),
        (
            Some(Compatibility),
            &[Matrix2],
            true,
            true,
            (Compatibility, Requested),
        ),
    ] {
        assert_eq!(
            select_mode(requested, peers, available, can_send_legacy).ok(),
            Some(expected),
            "{requested:?} {peers:?} {available} {can_send_legacy}"
        );
    }
    assert!(matches!(
        select_mode(Some(Matrix2), &[], false, true),
        Err(crate::protocol::RpcError {
            code: crate::protocol::RpcCode::Unsupported,
            ..
        })
    ));
}
