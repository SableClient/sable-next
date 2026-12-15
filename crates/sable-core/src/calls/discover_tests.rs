use matrix_sdk::ruma::{owned_room_id, owned_user_id};
use matrix_sdk::test_utils::mocks::MatrixMockServer;

use super::{Discovered, discover, mode_reason, select_mode};
use crate::calls::runtime::tests::member;
use crate::protocol::{CallMode, CallSessionId};

async fn discover_with_peers(
    mode: CallMode,
    peers: &[(u64, &str)],
    older_peers: bool,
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
        if older_peers {
            peer.identity = crate::calls::membership::sticky_identity(
                &peer.user_id,
                peer.own_device_id(),
                &member_id,
            );
        }
        peer.member_id = Some(member_id);
        let mut event = json!({
            "type": if mode == CallMode::Matrix2 {
                crate::calls::membership::RTC_MEMBER_EVENT_TYPE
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
                "type": crate::view::RTC_SLOT_TYPE, "state_key": crate::view::CALL_SLOT_ID,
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

#[tokio::test]
async fn joining_an_existing_call_uses_the_oldest_focus_in_every_mode() {
    for mode in [CallMode::Compatibility, CallMode::Matrix2] {
        let discovered =
            discover_with_peers(mode, &PEERS, false, Some("https://own.example.org")).await;
        assert_eq!(
            discovered.own.foci,
            vec!["https://oldest.example.org"],
            "{mode:?}"
        );
    }
}

#[tokio::test]
async fn joining_a_call_without_a_focus_uses_the_configured_fallback() {
    for mode in [CallMode::Compatibility, CallMode::Matrix2] {
        let discovered =
            discover_with_peers(mode, &[], false, Some("https://own.example.org")).await;
        assert_eq!(discovered.own.foci, vec!["https://own.example.org"]);
    }
}

#[tokio::test]
async fn a_matrix2_join_takes_the_identity_of_the_running_call() {
    for (peers, older_peers) in [(&[][..], false), (&PEERS[..], false), (&PEERS[..], true)] {
        let own = discover_with_peers(
            CallMode::Matrix2,
            peers,
            older_peers,
            Some("https://own.example.org"),
        )
        .await
        .own;
        let device = own.own_device_id();
        let expected = if older_peers {
            crate::calls::membership::sticky_identity(
                &own.user_id,
                device,
                own.member_id.as_deref().unwrap(),
            )
        } else {
            format!("{}:{device}", own.user_id)
        };
        assert_eq!(own.identity, expected, "{peers:?} {older_peers}");
    }
}

#[tokio::test]
async fn a_fresh_call_on_a_sticky_server_stays_compatible_with_element_call() {
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk_test::{JoinedRoomBuilder, event_factory::EventFactory};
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
    let factory = EventFactory::new().room(&room_id).sender(&own);
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(
                JoinedRoomBuilder::new(&room_id)
                    .add_state_event(
                        Raw::new(&json!({
                            "type": "m.room.create", "state_key": "", "event_id": "$create",
                            "origin_server_ts": 1, "sender": own,
                            "content": {"room_version": "10"},
                        }))
                        .unwrap()
                        .cast_unchecked(),
                    )
                    .add_state_event(factory.power_levels().set_users([(own.clone(), 100_i8)])),
            );
        })
        .await;
    let room = client.get_room(&room_id).unwrap();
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
            "extensions": {"org.matrix.msc4354.sticky_events": {"next_batch": "s1", "rooms": {}}}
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

    assert_eq!(discovered.own.mode, CallMode::Compatibility);
}

#[tokio::test]
async fn a_requested_matrix2_join_does_not_need_the_sticky_sync() {
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4354", true)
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
fn mode_selection_joins_state_event_peers_and_selects_sticky_only_when_available() {
    assert!(matches!(
        select_mode(None, &[member(CallMode::Compatibility, 1, &[])], true),
        Ok(CallMode::Compatibility)
    ));
    assert!(matches!(
        select_mode(Some(CallMode::Matrix2), &[], false),
        Err(crate::protocol::RpcError {
            code: crate::protocol::RpcCode::Unsupported,
            ..
        })
    ));
    assert!(matches!(
        select_mode(None, &[member(CallMode::Matrix2, 1, &[])], true),
        Ok(CallMode::Matrix2)
    ));
}

#[test]
fn mode_reason_names_what_pinned_the_mode() {
    use crate::protocol::CallModeReason::{Fresh, Requested, StickyOnly, StickyPeer};
    let compatibility = [member(CallMode::Compatibility, 1, &[])];
    let sticky = [member(CallMode::Matrix2, 1, &[])];
    assert_eq!(mode_reason(None, true, &[], true), StickyOnly);
    assert_eq!(
        mode_reason(Some(CallMode::Compatibility), false, &compatibility, true),
        Requested
    );
    assert_eq!(mode_reason(None, false, &compatibility, true), Fresh);
    assert_eq!(mode_reason(None, false, &sticky, true), StickyPeer);
    assert_eq!(mode_reason(None, false, &sticky, false), Fresh);
    assert_eq!(mode_reason(None, false, &[], true), Fresh);
}
