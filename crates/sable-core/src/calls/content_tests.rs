use matrix_sdk::ruma::owned_room_id;

use crate::calls::membership::CallMember;
use crate::calls::runtime::tests::member;
use crate::protocol::{CallIntent, CallMode};

fn content(
    room_id: &ruma::OwnedRoomId,
    own: &CallMember,
    intent: Option<CallIntent>,
) -> serde_json::Value {
    serde_json::to_value(super::content(room_id, own, intent)).unwrap()
}

fn content_at(
    room_id: &ruma::OwnedRoomId,
    own: &CallMember,
    intent: Option<CallIntent>,
    now_ms: u64,
) -> serde_json::Value {
    serde_json::to_value(super::content_at(room_id, own, intent, now_ms)).unwrap()
}

#[test]
fn a_matrix2_membership_has_the_merged_fields() {
    let mut own = member(CallMode::Matrix2, 100, &["wss://focus.example"]);
    own.member_id = Some("member".to_owned());
    let body = content(&owned_room_id!("!room:example.org"), &own, None);
    assert_eq!(body["slot_id"], "m.call#room");
    assert_eq!(body["sticky_key"], "member");
    assert_eq!(
        body["member"],
        serde_json::json!({"id":"member", "membership":"join"})
    );
    assert_eq!(body["transports"]["published"][0]["type"], "m.livekit");
    assert_eq!(
        body["transports"]["can_subscribe"],
        serde_json::json!(["m.livekit"])
    );
    assert_eq!(body["msc4354_sticky_key"], "member");
    assert_eq!(
        body["application"]["capabilities"],
        serde_json::json!(["m.render_audio", "m.render_video"])
    );
    assert!(body["application"].get("intent").is_none());
    own.slot = "m.call#ROOM";
    let element = content(&owned_room_id!("!room:example.org"), &own, None);
    assert_eq!(element["slot_id"], "m.call#ROOM");
    assert_eq!(
        element["member"],
        serde_json::json!({
            "id":"member", "membership":"join",
            "user_id":"@user:example.org", "device_id":"DEVICE",
        })
    );
    own.slot = "m.call#room";
    for (intent, value) in [
        (CallIntent::Audio, "m.audio"),
        (CallIntent::Video, "m.video"),
    ] {
        let body = content(&owned_room_id!("!room:example.org"), &own, Some(intent));
        assert_eq!(body["application"]["intent"], value);
        assert!(body["application"].get("m.call.intent").is_none());
    }
}

#[test]
fn a_compatibility_membership_matches_deployed_element_call() {
    let compatibility = member(CallMode::Compatibility, 7, &["https://sfu.example.org"]);
    let compatibility = content(
        &"!room:example.org".try_into().unwrap(),
        &compatibility,
        None,
    );
    assert_eq!(
        compatibility["focus_active"]["focus_selection"],
        "multi_sfu"
    );
    assert_eq!(
        compatibility["foci_preferred"][0]["livekit_service_url"],
        "https://sfu.example.org"
    );
}

#[test]
fn an_sfu_url_is_published_as_an_msc4195_transport() {
    let mut compatibility = member(CallMode::Compatibility, 7, &["wss://sfu.example.org"]);
    compatibility.member_id = Some("@user:example.org:DEVICE".to_owned());
    let compatibility = content(
        &"!room:example.org".try_into().unwrap(),
        &compatibility,
        None,
    );
    assert_eq!(
        compatibility["foci_preferred"],
        serde_json::json!([{"type": "livekit", "url": "wss://sfu.example.org"}])
    );
    assert_eq!(compatibility["membershipID"], "@user:example.org:DEVICE");

    let mut sticky = member(CallMode::Matrix2, 8, &["wss://sfu.example.org"]);
    sticky.member_id = Some("member".to_owned());
    let sticky = content(&"!room:example.org".try_into().unwrap(), &sticky, None);
    assert_eq!(
        sticky["transports"]["published"],
        serde_json::json!([{"type": "m.livekit", "url": "wss://sfu.example.org"}])
    );
}

#[test]
fn state_event_content_uses_the_room_call_shape_with_an_empty_call_id() {
    let compatibility = content(
        &"!room:example.org".try_into().unwrap(),
        &member(CallMode::Compatibility, 7, &["https://sfu.example.org"]),
        None,
    );
    assert_eq!(compatibility["application"], "m.call");
    assert_eq!(compatibility["call_id"], "");
    assert_eq!(
        compatibility["focus_active"]["focus_selection"],
        "multi_sfu"
    );
}

#[test]
fn matrix2_and_legacy_membership_content_differ_in_shape() {
    let room_id = owned_room_id!("!room:example.org");
    let mut own = member(CallMode::Matrix2, 1_000, &["wss://sfu.example.org"]);
    own.member_id = Some("m1".to_owned());
    own.screen_sharing = true;
    assert_eq!(
        content_at(&room_id, &own, Some(CallIntent::Video), 2_000),
        serde_json::json!({
            "application": {
                "type": "m.call",
                "intent": "m.video",
                "capabilities": ["m.render_audio", "m.render_video"],
            },
            "slot_id": "m.call#room",
            "member": {"id": "m1", "membership": "join"},
            "transports": {
                "published": [{"type": "m.livekit", "url": "wss://sfu.example.org"}],
                "can_subscribe": ["m.livekit"],
            },
            "msc4354_sticky_key": "m1",
            "sticky_key": "m1",
            "org.sable.screen_sharing": true,
        })
    );
    own.identity = "@user:example.org:DEVICE".to_owned();
    own.foci = vec!["https://sfu.example.org".to_owned()];
    own.mode = CallMode::Compatibility;
    own.member_id = Some(own.identity.clone());
    own.screen_sharing = false;
    assert_eq!(
        content_at(&room_id, &own, Some(CallIntent::Audio), 2_000),
        serde_json::json!({
            "application": "m.call", "call_id": "", "scope": "m.room",
            "device_id": "DEVICE",
            "membershipID": "@user:example.org:DEVICE",
            "created_ts": 1_000,
            "expires": 14_401_000,
            "focus_active": {"type": "livekit", "focus_selection": "multi_sfu"},
            "foci_preferred": [{
                "type": "livekit",
                "livekit_service_url": "https://sfu.example.org",
                "livekit_alias": "!room:example.org",
            }],
            "m.call.intent": "audio",
        })
    );
}

#[test]
fn renewal_extends_membership_beyond_four_hours_without_changing_session_identity() {
    let created = 1_000;
    let now = created + 5 * 60 * 60 * 1000;
    let member = member(
        CallMode::Compatibility,
        created,
        &["https://sfu.example.org"],
    );
    let body = content_at(&owned_room_id!("!room:example.org"), &member, None, now);
    assert_eq!(body["created_ts"], created);
    assert_eq!(body["membershipID"], member.identity);
    assert_eq!(
        body["expires"].as_u64().unwrap() + created,
        now + 14_400_000
    );
    let membership: ruma::events::call::member::CallMemberEventContent =
        serde_json::from_value(body).unwrap();
    assert_eq!(
        serde_json::to_value(membership).unwrap()["created_ts"],
        created
    );
}

#[test]
fn the_call_intent_rides_where_each_membership_format_reads_it() {
    let room_id = owned_room_id!("!room:example.org");
    let legacy = content(
        &room_id,
        &member(CallMode::Compatibility, 7, &["https://sfu.example.org"]),
        Some(CallIntent::Video),
    );
    assert_eq!(legacy["m.call.intent"], "video");

    let mut sticky = member(CallMode::Matrix2, 8, &["https://sfu.example.org"]);
    sticky.member_id = Some("member".to_owned());
    let sticky = content(&room_id, &sticky, Some(CallIntent::Audio));
    assert_eq!(sticky["application"]["intent"], "m.audio");
    assert!(sticky.get("m.call.intent").is_none());
}

#[test]
fn sable_flags_are_top_level_and_leave_the_membership_untouched() {
    type Flag = (&'static str, fn(&mut CallMember) -> &mut bool);

    let room_id = owned_room_id!("!room:example.org");
    let flags: [Flag; 2] = [
        ("org.sable.screen_sharing", |own| &mut own.screen_sharing),
        ("org.sable.deafened", |own| &mut own.deafened),
    ];
    for mode in [CallMode::Compatibility, CallMode::Matrix2] {
        for (field, flag) in flags {
            let mut own = member(mode, 7, &["https://sfu.example.org"]);
            own.member_id = Some("member".to_owned());
            let quiet = content_at(&room_id, &own, None, 9_000);
            assert!(quiet.get(field).is_none());

            *flag(&mut own) = true;
            let flagged = content_at(&room_id, &own, None, 9_000);
            assert_eq!(flagged[field], true);

            let mut stripped = flagged;
            stripped.as_object_mut().unwrap().remove(field);
            assert_eq!(stripped, quiet);
        }
    }
}

#[test]
fn a_republish_while_sharing_keeps_created_ts() {
    let room_id = owned_room_id!("!room:example.org");
    let mut own = member(CallMode::Compatibility, 4_000, &["https://sfu.example.org"]);
    own.screen_sharing = true;
    let body = content_at(&room_id, &own, None, 9_000);
    assert_eq!(body["created_ts"], 4_000);
    assert_eq!(body["org.sable.screen_sharing"], true);
}
