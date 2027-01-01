use matrix_sdk::ruma::{device_id, owned_user_id, user_id};

use serde_json::json;

use super::{
    CallMember, StickyMemberships, advertised_service_urls, membership_state_key, sticky_member,
};
use crate::CallMode;

#[test]
fn a_sticky_member_uses_the_specified_identity_without_a_device_claim() {
    let raw = json!({
        "type":"m.rtc.member",
        "sender":"@alice:example.com",
        "content":{
            "slot_id":"m.call#room",
            "application":{"type":"m.call"},
            "member":{"id":"memberABC","membership":"join"},
            "transports":{"published":[{"type":"m.livekit","url":"wss://focus.example.com"}]}
        }
    });
    let member = sticky_member(&raw).unwrap();
    assert_eq!(member.device_id, None);
    assert_eq!(
        member.identity,
        "M3VnsLXrkbxIDINXO64u8PZzFyD9ZYFiQULR2dshWYs"
    );
    assert_eq!(
        member.focus_servers["wss://focus.example.com"].as_str(),
        "example.com"
    );
}

fn member(device: &str, created_ts: u64, foci: &[&str]) -> CallMember {
    CallMember {
        user_id: owned_user_id!("@kris:localhost"),
        device_id: Some(device.into()),
        member_id: None,
        event_id: None,
        identity: format!("@kris:localhost:{device}"),
        alternate_identity: None,
        mode: CallMode::Compatibility,
        slot: crate::slot::LEGACY_SLOT_ID,
        created_ts,
        joined_ts: created_ts,
        expires_at_ms: None,
        foci: foci.iter().map(|url| (*url).to_owned()).collect(),
        screen_sharing: false,
        deafened: false,
        focus_servers: std::collections::HashMap::default(),
    }
}

#[test]
fn test_a_rejoin_is_a_different_generation() {
    assert!(!member("PHONE", 100, &[]).same_generation(&member("PHONE", 200, &[])));
    assert!(member("PHONE", 100, &[]).same_generation(&member("PHONE", 100, &[])));
}

#[test]
fn test_two_devices_of_one_user_are_two_members() {
    let laptop = member("LAPTOP", 100, &[]);

    assert!(!laptop.same_generation(&member("PHONE", 100, &[])));
    assert!(laptop.is_own(user_id!("@kris:localhost"), device_id!("LAPTOP")));
    assert!(!laptop.is_own(user_id!("@kris:localhost"), device_id!("PHONE")));
}

#[test]
fn test_the_running_calls_focus_wins_and_does_not_repeat() {
    let members = [
        member("LAPTOP", 100, &["https://sfu.one"]),
        member("PHONE", 110, &["https://sfu.one", "https://sfu.two"]),
    ];

    assert_eq!(
        advertised_service_urls(&members),
        vec!["https://sfu.one".to_owned(), "https://sfu.two".to_owned()]
    );
}

#[test]
fn test_a_sticky_member_reads_the_screen_share_and_deafened_flags() {
    let mut event = sticky_event("$a", 100);
    let quiet = sticky_member(&event).unwrap();
    assert!(!quiet.screen_sharing);
    assert!(!quiet.deafened);
    event["content"]["org.sable.screen_sharing"] = json!(true);
    event["content"]["org.sable.deafened"] = json!(true);
    let flagged = sticky_member(&event).unwrap();
    assert!(flagged.screen_sharing);
    assert!(flagged.deafened);
}

#[test]
fn a_sticky_member_can_publish_on_the_sfu_of_another_server() {
    let mut event = sticky_event("$a", 100);
    event["content"]["transports"]["published"][0]["server_name"] = json!("other.example");
    let member = sticky_member(&event).unwrap();
    assert_eq!(
        member.focus_servers["wss://sfu.example"].as_str(),
        "other.example"
    );
}

#[test]
fn a_member_in_the_element_call_slot_is_kept_apart_from_the_specified_slot() {
    let mut event = sticky_event("$a", 100);
    assert_eq!(sticky_member(&event).unwrap().slot, "m.call#room");
    event["content"]["slot_id"] = json!("m.call#ROOM");
    assert_eq!(sticky_member(&event).unwrap().slot, "m.call#ROOM");
}

#[test]
fn only_the_merged_membership_format_joins_a_matrix2_call() {
    for (pointer, value) in [
        ("/type", json!("org.matrix.msc4143.rtc.member")),
        ("/content/slot_id", json!("m.call#other")),
        ("/content/application/type", json!("m.other")),
        ("/content/member/membership", json!("leave")),
        ("/content/member/id", json!("")),
    ] {
        let mut event = sticky_event("$a", 100);
        assert!(sticky_member(&event).is_some());
        *event.pointer_mut(pointer).unwrap() = value;
        assert_eq!(sticky_member(&event), None, "{pointer}");
    }
}

#[test]
fn a_transport_must_be_a_livekit_sfu_url() {
    for (field, value) in [
        ("type", json!("livekit")),
        ("url", json!("https://sfu.example")),
        ("url", serde_json::Value::Null),
    ] {
        let mut event = sticky_event("$a", 100);
        event["content"]["transports"]["published"][0][field] = value;
        assert_eq!(
            sticky_member(&event).unwrap().foci,
            Vec::<String>::new(),
            "{field}"
        );
    }
}

#[test]
fn an_element_call_transport_is_understood_in_its_own_slot() {
    let transport = |published: serde_json::Value| {
        let mut event = sticky_event("$a", 100);
        event["content"]["slot_id"] = json!("m.call#ROOM");
        event["content"]["member"]["device_id"] = json!("PHONE");
        event["content"]["transports"]["published"] = json!([published]);
        let mut store = StickyMemberships::default();
        assert!(store.apply(&event, 100));
        store.members(100).remove(0)
    };
    let url = "wss://sfu.example";
    let service = "https://jwt.example";

    let remote = transport(json!({"type": "livekit", "url": url, "server_name": "other.example"}));
    assert_eq!(remote.foci, [url]);
    assert_eq!(remote.focus_servers[url].as_str(), "other.example");
    assert_eq!(remote.alternate_identity, None);

    let old = transport(json!({"type": "livekit", "livekit_service_url": service}));
    assert_eq!(old.foci, [service]);
    assert_eq!(
        old.alternate_identity.as_deref(),
        Some("@kris:localhost:PHONE")
    );

    let both = transport(json!({"type": "m.livekit", "url": url, "livekit_service_url": service}));
    assert_eq!(both.foci, [url]);
    assert_eq!(
        both.alternate_identity.as_deref(),
        Some("@kris:localhost:PHONE")
    );
}

#[test]
fn an_sfu_url_is_not_a_service_to_publish_on() {
    let members = [member("PHONE", 110, &["wss://sfu.one", "https://sfu.two"])];

    assert_eq!(
        advertised_service_urls(&members),
        vec!["https://sfu.two".to_owned()]
    );
}

fn sticky_event(id: &str, origin: u64) -> serde_json::Value {
    json!({
        "type": "m.rtc.member", "sender": "@kris:localhost", "event_id": id,
        "origin_server_ts": origin, "msc4354_sticky": {"duration_ms": 900_000},
        "content": {
            "sticky_key": "member", "msc4354_sticky_key": "member", "slot_id": "m.call#room",
            "application": {"type": "m.call"},
            "member": {"id": "member", "membership": "join"},
            "transports": {"published": [{"type": "m.livekit", "url": "wss://sfu.example"}]}
        }
    })
}

#[test]
fn redaction_removes_membership_and_rejects_stale_replays() {
    let mut store = StickyMemberships::default();
    let event = sticky_event("$member", 100);
    assert!(store.apply(&event, 100));
    store.redact("$member", 200);
    assert_eq!(store.members(200), Vec::<CallMember>::new());
    assert!(!store.apply(&event, 200));
    assert!(!store.apply(&sticky_event("$older", 50), 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
    assert!(store.apply(&sticky_event("$renewed", 300), 300));
    assert_eq!(store.members(300).len(), 1);
}

#[test]
fn redaction_before_decryption_prevents_a_late_join() {
    let mut store = StickyMemberships::default();
    store.redact("$member", 200);
    assert!(!store.apply(&sticky_event("$member", 100), 300));
    assert_eq!(store.members(300), Vec::<CallMember>::new());
}

#[test]
fn redacting_an_older_event_preserves_its_replacement() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$old", 100), 100));
    assert!(store.apply(&sticky_event("$new", 200), 200));
    store.redact("$old", 300);
    assert_eq!(store.members(300).len(), 1);
}

#[test]
fn non_sticky_and_expired_events_cannot_replace_a_live_member() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$live", 100), 100));
    let mut event = sticky_event("$zero-duration", 1_000_000);
    event["msc4354_sticky"]["duration_ms"] = json!(0);
    assert!(!store.apply(&event, 200));
    let mut event = sticky_event("$expired", 200);
    event["unsigned"] = json!({"sticky_duration_remaining_ms": 0});
    assert!(!store.apply(&event, 200));
    assert_eq!(store.members(200).len(), 1);
}

#[test]
fn encrypted_memberships_bind_join_and_leave_to_the_sending_device() {
    let (phone, laptop) = (Some(device_id!("PHONE")), Some(device_id!("LAPTOP")));
    let mut store = StickyMemberships::default();
    assert!(store.apply_encrypted(&sticky_event("$a", 100), phone, 100));
    assert_eq!(store.members(100)[0].device_id.as_deref(), phone);
    let mut replacement = sticky_event("$b", 200);
    assert!(!store.apply_encrypted(&replacement, laptop, 200));
    replacement["content"]["member"]["membership"] = json!("leave");
    assert!(!store.apply_encrypted(&replacement, laptop, 200));
    assert_eq!(store.members(200).len(), 1);
    assert!(store.apply_encrypted(&replacement, phone, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
}

#[test]
fn plaintext_cannot_join_or_replace_a_member_in_an_encrypted_room() {
    let phone = Some(device_id!("PHONE"));
    let mut store = StickyMemberships::default();
    assert!(store.apply_encrypted(&sticky_event("$a", 100), None, 100));
    assert_eq!(store.members(100), Vec::<CallMember>::new());
    assert!(store.apply_encrypted(&sticky_event("$b", 200), phone, 200));
    assert!(!store.apply_encrypted(&sticky_event("$c", 300), None, 300));
    assert_eq!(store.members(300).len(), 1);
    assert!(!store.apply_encrypted(&sticky_event("$b", 200), phone, 400));
}

#[test]
fn a_different_device_with_the_same_member_id_has_a_new_join_time() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$a", 100), 100));
    assert!(store.apply_encrypted(&sticky_event("$b", 200), Some(device_id!("LAPTOP")), 200));
    let member = &store.members(200)[0];
    assert_eq!(member.device_id.as_deref(), Some(device_id!("LAPTOP")));
    assert_eq!(member.joined_ts, 200);
}

#[test]
fn the_unstable_event_type_is_not_in_the_map() {
    let mut store = StickyMemberships::default();
    let mut event = sticky_event("$a", 100);
    event["type"] = json!("org.matrix.msc4143.rtc.member");
    assert!(!store.apply(&event, 100));
}

#[test]
fn sticky_expiry_uses_the_envelope_and_receipt_ttl_without_extending_replays() {
    let mut store = StickyMemberships::default();
    let event = sticky_event("$a", 100);
    assert!(store.apply(&event, 200));
    assert_eq!(store.members(200)[0].expires_at_ms, Some(900_100));
    assert_eq!(store.members(900_100), Vec::<CallMember>::new());
    let mut event = sticky_event("$b", 500);
    event["unsigned"] = serde_json::json!({"msc4354_sticky_duration_ttl_ms": 300});
    assert!(store.apply(&event, 1000));
    assert_eq!(store.members(1000)[0].expires_at_ms, Some(1300));
    assert!(!store.apply(&event, 1100));
    assert_eq!(store.members(1300), Vec::<CallMember>::new());
}

#[test]
fn sticky_expiry_accepts_the_stable_remaining_duration() {
    let mut store = StickyMemberships::default();
    let mut event = sticky_event("$a", 100);
    event["unsigned"] = json!({"sticky_duration_remaining_ms": 300});
    assert!(store.apply(&event, 1000));
    assert_eq!(store.members(1000)[0].expires_at_ms, Some(1300));
}

#[test]
fn sticky_expiry_without_a_ttl_does_not_extend_a_future_timestamp() {
    let mut store = StickyMemberships::default();
    let event = sticky_event("$future", 2_000);
    assert!(store.apply(&event, 1_000));
    assert_eq!(store.members(1_000)[0].expires_at_ms, Some(901_000));
    assert_eq!(store.members(901_000), Vec::<CallMember>::new());
}

#[test]
fn sticky_tombstones_override_older_memberships_and_are_sender_scoped() {
    let mut store = StickyMemberships::default();
    let event = sticky_event("$a", 100);
    assert!(store.apply(&event, 100));
    let mut leave = sticky_event("$b", 200);
    leave["content"] = json!({"sticky_key": "member"});
    leave["sender"] = serde_json::json!("@other:localhost");
    assert!(store.apply(&leave, 200));
    assert_eq!(store.members(200).len(), 1);
    leave["sender"] = serde_json::json!("@kris:localhost");
    assert!(store.apply(&leave, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
    assert!(!store.apply(&event, 300));
    assert_eq!(store.members(300), Vec::<CallMember>::new());
}

#[test]
fn a_sticky_renewal_keeps_the_time_the_member_joined() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$a", 100), 100));
    assert!(store.apply(&sticky_event("$b", 600_000), 600_000));
    let member = &store.members(600_000)[0];
    assert_eq!(member.created_ts, 600_000);
    assert_eq!(member.joined_ts, 100);

    let mut rejoin = sticky_event("$c", 700_000);
    rejoin["content"]["member"]["id"] = serde_json::json!("fresh");
    rejoin["content"]["sticky_key"] = json!("fresh");
    rejoin["content"]["msc4354_sticky_key"] = json!("fresh");
    assert!(store.apply(&rejoin, 700_000));
    let fresh = store
        .members(700_000)
        .into_iter()
        .find(|member| member.member_id.as_deref() == Some("fresh"));
    assert_eq!(fresh.map(|member| member.joined_ts), Some(700_000));
}

#[test]
fn a_sticky_leave_that_names_its_slot_is_a_tombstone() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$a", 100), 100));
    let mut leave = sticky_event("$b", 200);
    leave["content"] = json!({"slot_id": "m.call#room", "msc4354_sticky_key": "member"});
    assert!(store.apply(&leave, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
}

#[test]
fn an_explicit_sticky_leave_is_a_tombstone() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$a", 100), 100));
    let mut leave = sticky_event("$b", 200);
    leave["content"] = serde_json::json!({
        "slot_id": "m.call#room",
        "member": {"id": "member", "membership": "leave"},
        "leave_reason": {"code": "leave"},
        "msc4354_sticky_key": "member",
    });
    assert!(store.apply(&leave, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
}

#[test]
fn a_non_joined_membership_replaces_an_older_join() {
    let mut store = StickyMemberships::default();
    let joined = sticky_event("$a", 100);
    assert!(store.apply(&joined, 100));
    let mut updated = sticky_event("$b", 200);
    updated["content"]["member"]["membership"] = serde_json::json!("other");
    assert!(store.apply(&updated, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
    assert!(!store.apply(&joined, 300));
}

#[test]
fn sticky_order_uses_server_expiry_and_event_id_not_receipt_time() {
    let mut store = StickyMemberships::default();
    let newer = sticky_event("$z", 200);
    assert!(store.apply(&newer, 200));
    let mut stale = sticky_event("$a", 100);
    stale["unsigned"] = serde_json::json!({"msc4354_sticky_duration_ttl_ms":900_000});
    assert!(!store.apply(&stale, 1000));
    stale["origin_server_ts"] = serde_json::json!(200);
    assert!(!store.apply(&stale, 1000));
    assert_eq!(store.members(1000)[0].created_ts, 200);
}

#[test]
fn sticky_order_uses_the_unclamped_duration() {
    let mut store = StickyMemberships::default();
    let mut first = sticky_event("$a", 100);
    first["msc4354_sticky"]["duration_ms"] = serde_json::json!(3_600_200);
    assert!(store.apply(&first, 100));
    let mut second = sticky_event("$b", 200);
    second["msc4354_sticky"]["duration_ms"] = serde_json::json!(3_600_000);
    assert!(!store.apply(&second, 200));
    assert_eq!(store.members(200)[0].created_ts, 100);
}

#[test]
fn a_newer_malformed_membership_counts_as_a_leave() {
    for (field, value) in [
        ("slot_id", serde_json::json!("m.call#OTHER")),
        ("application", serde_json::json!({"type":"other"})),
        ("member", serde_json::json!({"id": "member"})),
    ] {
        let mut store = StickyMemberships::default();
        assert!(store.apply(&sticky_event("$a", 100), 100));
        let mut event = sticky_event("$b", 200);
        event["content"][field] = value;
        assert!(store.apply(&event, 200));
        assert_eq!(store.members(200), Vec::<CallMember>::new());
    }
}

#[test]
fn a_sticky_member_id_must_match_its_sticky_key() {
    let mut store = StickyMemberships::default();
    let mut event = sticky_event("$mismatch", 100);
    event["content"]["member"]["id"] = serde_json::json!("other");
    assert!(store.apply(&event, 100));
    assert_eq!(store.members(100), Vec::<CallMember>::new());
}
#[tokio::test]
async fn state_memberships_survive_the_sdk_store_for_both_focus_modes() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, room_id, serde::Raw};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!call:example.org");
    let now = crate::now_ms();
    let mut builder = JoinedRoomBuilder::new(room_id);
    for (device, selection) in [("LEGACY", "oldest_membership"), ("COMPAT", "multi_sfu")] {
        let event = json!({
            "type": "org.matrix.msc3401.call.member",
            "state_key": format!("_@user:example.org_{device}_m.call"),
            "sender": "@user:example.org", "event_id": format!("${device}"),
            "origin_server_ts": now,
            "content": {
                "application": "m.call", "call_id": "", "scope": "m.room",
                "device_id": device, "created_ts": now, "expires": 14_400_000,
                "focus_active": {"type":"livekit", "focus_selection": selection},
                "foci_preferred": [{"type":"livekit", "livekit_service_url":"https://sfu.example.org", "livekit_alias":room_id}],
                "org.sable.deafened": device == "COMPAT"
            }
        });
        builder = builder.add_state_event(
            Raw::new(&event)
                .unwrap()
                .cast_unchecked::<AnySyncStateEvent>(),
        );
    }
    let room = server.sync_room(&client, builder).await;
    let members = super::active_members(&room).await;
    assert_eq!(members.len(), 2);
    for (device, mode) in [
        ("LEGACY", CallMode::Compatibility),
        ("COMPAT", CallMode::Compatibility),
    ] {
        let member = members
            .iter()
            .find(|member| {
                member
                    .device_id
                    .as_deref()
                    .is_some_and(|id| id.as_str() == device)
            })
            .unwrap();
        assert_eq!(member.mode, mode);
        assert_eq!(member.deafened, device == "COMPAT");
        assert_eq!(member.identity, format!("@user:example.org:{device}"));
        assert_eq!(
            member.member_id.as_deref(),
            Some(format!("@user:example.org:{device}").as_str())
        );
        assert_eq!(member.foci, ["https://sfu.example.org"]);
    }
}

#[tokio::test]
async fn state_membership_uses_its_custom_membership_id() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, room_id, serde::Raw};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!call:example.org");
    let now = crate::now_ms();
    let event = json!({
        "type": "org.matrix.msc3401.call.member",
        "state_key": "_@user:example.org_DEVICE_m.call",
        "sender": "@user:example.org", "event_id": "$custom",
        "origin_server_ts": now,
        "content": {
            "application": "m.call", "call_id": "", "scope": "m.room",
            "device_id": "DEVICE", "membershipID": "custom-membership",
            "created_ts": now, "expires": 14_400_000,
            "focus_active": {"type":"livekit", "focus_selection":"multi_sfu"},
            "foci_preferred": [{"type":"livekit", "livekit_service_url":"https://sfu.example.org", "livekit_alias":room_id}]
        }
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_state_event(
                Raw::new(&event)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;

    let members = super::active_members(&room).await;
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].member_id.as_deref(), Some("custom-membership"));
    assert_eq!(members[0].identity, "@user:example.org:DEVICE");
}

#[tokio::test]
async fn a_state_membership_on_an_sfu_url_uses_the_msc4195_identity() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, room_id, serde::Raw};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!call:example.com");
    let now = crate::now_ms();
    let event = json!({
        "type": "org.matrix.msc3401.call.member",
        "state_key": "_@alice:example.com_DEVICE_m.call",
        "sender": "@alice:example.com", "event_id": "$element",
        "origin_server_ts": now,
        "content": {
            "application": "m.call", "call_id": "", "scope": "m.room",
            "device_id": "DEVICE", "membershipID": "memberABC",
            "created_ts": now, "expires": 14_400_000,
            "focus_active": {"type":"livekit", "focus_selection":"multi_sfu"},
            "foci_preferred": [{"type":"livekit", "url":"wss://sfu.example.com"}]
        }
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_state_event(
                Raw::new(&event)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;

    let members = super::active_members(&room).await;
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].foci, ["wss://sfu.example.com"]);
    assert_eq!(
        members[0].focus_servers["wss://sfu.example.com"].as_str(),
        "example.com"
    );
    assert_eq!(
        members[0].identity,
        "M3VnsLXrkbxIDINXO64u8PZzFyD9ZYFiQULR2dshWYs"
    );
}

fn tombstone(extra: &serde_json::Value) -> serde_json::Value {
    let mut event = json!({
        "type": "m.rtc.member",
        "sender": "@a:example.org",
        "event_id": "$e",
        "origin_server_ts": 1_000,
        "msc4354_sticky": { "duration_ms": 5_000 },
        "content": { "msc4354_sticky_key": "k", "slot_id": "m.call#room" },
    });
    for (key, value) in extra.as_object().expect("object") {
        event[key] = value.clone();
    }
    event
}

#[test]
fn a_tombstone_applies_and_wrong_typed_fields_reject_the_event() {
    let apply = |event: serde_json::Value| StickyMemberships::default().apply(&event, 1_000);
    assert!(apply(tombstone(&json!({}))));
    assert!(!apply(tombstone(&json!({
        "msc4354_sticky": null, "sticky": { "duration_ms": 5_000 }
    }))));
    assert!(!apply(tombstone(&json!({
        "msc4354_sticky": { "duration_ms": "5" }, "sticky": { "duration_ms": 5_000 }
    }))));
    assert!(!apply(tombstone(&json!({
        "msc4354_sticky": null, "sticky": { "duration_ms": 5_000 }, "type": 3
    }))));
    assert!(!apply(tombstone(&json!({ "sender": 3 }))));
    assert!(!apply(tombstone(&json!({ "event_id": "" }))));
    assert!(!apply(tombstone(&json!({ "origin_server_ts": "1" }))));
    assert!(!apply(tombstone(&json!({ "content": "x" }))));
    assert!(!apply(json!("x")));
}

#[test]
fn either_sticky_key_names_the_member_but_they_must_agree() {
    let key = |content: serde_json::Value| {
        let mut event = tombstone(&json!({}));
        event["content"] = content;
        StickyMemberships::default().apply(&event, 1_000)
    };
    assert!(key(json!({"sticky_key": "k"})));
    assert!(key(json!({"msc4354_sticky_key": "k"})));
    assert!(key(json!({"sticky_key": "k", "msc4354_sticky_key": "k"})));
    assert!(!key(
        json!({"sticky_key": "k", "msc4354_sticky_key": "other"})
    ));
    assert!(!key(json!({"sticky_key": ""})));
    assert!(!key(json!({})));
}

#[test]
fn a_newer_membership_that_breaks_the_schema_leaves_the_slot() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$a", 100), 100));
    let mut broken = sticky_event("$b", 200);
    broken["content"]
        .as_object_mut()
        .expect("object")
        .remove("application");

    assert!(store.apply(&broken, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
}

#[test]
fn a_bare_sticky_key_removes_a_stable_member() {
    let mut store = StickyMemberships::default();
    assert!(store.apply(&sticky_event("$a", 100), 100));
    let mut bare = sticky_event("$b", 200);
    bare["content"] = json!({ "sticky_key": "member" });

    assert!(store.apply(&bare, 200));
    assert_eq!(store.members(200), Vec::<CallMember>::new());
}

#[tokio::test]
async fn a_focus_with_both_endpoints_offers_both_identities() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, room_id, serde::Raw};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!call:example.com");
    let now = crate::now_ms();
    let mut builder = JoinedRoomBuilder::new(room_id);
    for (device, focus) in [
        (
            "BOTH",
            json!({"type":"livekit", "livekit_service_url":"https://jwt.example.com", "livekit_alias":room_id, "url":"wss://sfu.example.com"}),
        ),
        (
            "ONE",
            json!({"type":"livekit", "livekit_service_url":"https://jwt.example.com", "livekit_alias":room_id}),
        ),
    ] {
        let event = json!({
            "type": "org.matrix.msc3401.call.member",
            "state_key": format!("_@alice:example.com_{device}_m.call"),
            "sender": "@alice:example.com", "event_id": format!("${device}"),
            "origin_server_ts": now,
            "content": {
                "application": "m.call", "call_id": "", "scope": "m.room",
                "device_id": device, "membershipID": "memberABC",
                "created_ts": now, "expires": 14_400_000,
                "focus_active": {"type":"livekit", "focus_selection":"multi_sfu"},
                "foci_preferred": [focus]
            }
        });
        builder = builder.add_state_event(
            Raw::new(&event)
                .unwrap()
                .cast_unchecked::<AnySyncStateEvent>(),
        );
    }
    let room = server.sync_room(&client, builder).await;

    for member in super::active_members(&room).await {
        let both = member.device_id.as_deref() == Some(device_id!("BOTH"));
        assert_eq!(member.foci, ["https://jwt.example.com"]);
        assert_eq!(
            member.alternate_identity.as_deref(),
            both.then_some("M3VnsLXrkbxIDINXO64u8PZzFyD9ZYFiQULR2dshWYs")
        );
    }
}

#[test]
fn test_a_membership_is_keyed_per_device() {
    let user = user_id!("@kris:localhost");

    let first = membership_state_key(user, device_id!("AAAAAAAA"), "12");
    let second = membership_state_key(user, device_id!("BBBBBBBB"), "12");

    assert_eq!(first.as_ref(), "_@kris:localhost_AAAAAAAA_m.call");
    assert_ne!(
        first.as_ref(),
        second.as_ref(),
        "two devices sharing a state key means the second evicts the first"
    );
}

#[test]
fn test_experimental_room_versions_use_namespaced_state_keys() {
    for version in ["org.matrix.msc3757", "org.matrix.msc3779.10"] {
        let key =
            membership_state_key(user_id!("@user:example.org"), device_id!("DEVICE"), version);
        assert_eq!(key.as_ref(), "@user:example.org_DEVICE_m.call");
    }
}

#[test]
fn test_the_state_key_carries_the_users_own_id() {
    let key = membership_state_key(user_id!("@kris:localhost"), device_id!("DEVICEID"), "12");

    assert_eq!(key.user_id(), user_id!("@kris:localhost"));
}
