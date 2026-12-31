use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::Arc,
};

use base64::Engine as _;
use matrix_sdk::{
    ruma::{device_id, event_id, owned_device_id, owned_room_id, owned_user_id, room_id},
    test_utils::mocks::MatrixMockServer,
};
use matrix_sdk_ui::sync_service::SyncService;
use sable_model::rtc_slot::{LEGACY_SLOT_ID, SLOT_ID};
use tokio::sync::Mutex;

use super::{
    CallMember, CallMode, CallSessionId, ReceivedKey, Refreshed, State, backend_id, member_service,
    own_is_present, refresh,
};
use crate::{Core, SignedIn};
use crate::{protocol::CallBackendView, session::Session, store::MemorySessionStore};

pub(in crate::calls) fn member(mode: CallMode, created_ts: u64, foci: &[&str]) -> CallMember {
    CallMember {
        user_id: owned_user_id!("@user:example.org"),
        device_id: Some(device_id!("DEVICE").to_owned()),
        member_id: None,
        event_id: None,
        identity: "@user:example.org:DEVICE".to_owned(),
        alternate_identity: None,
        mode,
        slot: if mode == CallMode::Matrix2 {
            SLOT_ID
        } else {
            LEGACY_SLOT_ID
        },
        created_ts,
        joined_ts: created_ts,
        expires_at_ms: None,
        foci: foci.iter().map(ToString::to_string).collect(),
        screen_sharing: false,
        deafened: false,
        focus_servers: HashMap::default(),
    }
}

fn key(index: u8, key: &[u8], member_id: Option<&str>, sent_ts: u64) -> ReceivedKey {
    ReceivedKey {
        mode: CallMode::Compatibility,
        member_id: member_id.map(str::to_owned),
        claimed_device_id: None,
        sent_ts: Some(sent_ts),
        index,
        key: key.to_vec(),
    }
}

const GET_TOKEN: &str = "/_matrix/client/unstable/io.element.msc4195/rtc/livekit/get_token";

fn token(sub: &str, room: &str) -> String {
    let claims = serde_json::json!({"sub": sub, "video": {"room": room}});
    format!(
        "x.{}.x",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string())
    )
}

async fn test_session() -> (
    SignedIn,
    tokio::sync::mpsc::UnboundedReceiver<crate::protocol::CoreEvent>,
) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, events) = crate::test_support::signed_in_core(&server, client).await;
    (core.signed_in().unwrap(), events)
}

async fn provision_backend(
    room: &matrix_sdk::Room,
    state: &parking_lot::Mutex<State>,
    own: &CallMember,
    backend: (String, String, Option<ruma::OwnedServerName>),
) {
    let (core, _events) = test_session().await;
    super::provision_missing(&core, CallSessionId(1), room, state, own, vec![backend]).await;
}

async fn key_delivery_events(
    mode: CallMode,
    cross_signed: bool,
) -> Vec<crate::protocol::CoreEvent> {
    let server = MatrixMockServer::new().await;
    server.mock_crypto_endpoints_preset().await;
    let alice = server
        .client_builder_for_crypto_end_to_end(
            &owned_user_id!("@alice:example.org"),
            &owned_device_id!("4L1C3"),
        )
        .build()
        .await;
    let bob = server
        .client_builder_for_crypto_end_to_end(
            &owned_user_id!("@bob:example.org"),
            &owned_device_id!("B0B0B0B0B"),
        )
        .build()
        .await;
    bob.encryption()
        .bootstrap_cross_signing(None)
        .await
        .unwrap();
    if cross_signed {
        alice
            .encryption()
            .bootstrap_cross_signing(None)
            .await
            .unwrap();
    }
    server.exchange_e2ee_identities(&alice, &bob).await;
    let room_id = owned_room_id!("!call:example.org");
    let room = server.sync_joined_room(&alice, &room_id).await;
    let mut sender = member(mode, 1, &["https://sfu.example.org"]);
    sender.user_id = alice.user_id().unwrap().to_owned();
    sender.device_id = Some(alice.device_id().unwrap().to_owned());
    sender.member_id = Some("alice-member".to_owned());
    sender.identity = "alice-livekit-identity".to_owned();
    let mut receiver = member(mode, 1, &["https://sfu.example.org"]);
    receiver.user_id = bob.user_id().unwrap().to_owned();
    receiver.device_id = Some(bob.device_id().unwrap().to_owned());
    receiver.member_id = Some("bob-member".to_owned());
    let state = Arc::new(parking_lot::Mutex::new(State::new(
        receiver.clone(),
        vec![sender.clone(), receiver.clone()],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    )));
    let (_guards, mut events) = {
        let (core, events) =
            crate::test_support::signed_in_core(&server, server.client_builder().build().await)
                .await;
        let core = core.signed_in().unwrap();
        (
            super::watch_keys(&core, &bob, CallSessionId(1), room_id.clone(), state),
            events,
        )
    };
    let synced = server
        .mock_capture_put_to_device_then_sync_back(alice.user_id().unwrap(), &bob)
        .await;
    let mut distributor = super::keys::KeyDistributor::new(
        room_id,
        sender.user_id.clone(),
        sender.device_id.clone().unwrap(),
        sender.member_id.clone().unwrap(),
        sender.identity.clone(),
        sender.slot,
    );
    assert!(matches!(
        distributor.roll(&room, &[receiver]).await,
        super::keys::Rolled::Rotated { .. }
    ));
    synced.await;
    std::iter::from_fn(|| events.try_recv().ok()).collect()
}

async fn received_key_identities(mode: CallMode, cross_signed: bool) -> Vec<String> {
    key_delivery_events(mode, cross_signed)
        .await
        .into_iter()
        .filter_map(|event| match event {
            crate::protocol::CoreEvent::CallEncryptionKey {
                identity,
                own: false,
                ..
            } => Some(identity),
            _ => None,
        })
        .collect()
}

#[tokio::test]
async fn encrypted_media_key_reaches_another_sable_call_member() {
    for mode in [CallMode::Compatibility, CallMode::Matrix2] {
        assert_eq!(
            received_key_identities(mode, true).await,
            ["alice-livekit-identity"],
            "{mode:?}"
        );
    }
}

#[tokio::test]
async fn a_media_key_from_a_device_that_is_not_cross_signed_is_ignored() {
    for mode in [CallMode::Compatibility, CallMode::Matrix2] {
        assert_eq!(
            received_key_identities(mode, false).await,
            Vec::<String>::new(),
            "{mode:?}"
        );
    }
}

#[tokio::test]
async fn a_member_whose_key_was_ignored_is_flagged_as_unverified() {
    let unverified = |cross_signed| async move {
        key_delivery_events(CallMode::Matrix2, cross_signed)
            .await
            .into_iter()
            .filter_map(|event| match event {
                crate::protocol::CoreEvent::CallMembers { members, .. } => Some(members),
                _ => None,
            })
            .next_back()
            .unwrap_or_default()
            .into_iter()
            .filter(|member| member.unverified_device)
            .map(|member| member.user_id.to_string())
            .collect::<Vec<_>>()
    };

    assert_eq!(unverified(false).await, ["@alice:example.org"]);
    assert_eq!(unverified(true).await, Vec::<String>::new());
}

async fn join_without_an_open_slot(
    users_default: u8,
    slot: wiremock::ResponseTemplate,
) -> (
    MatrixMockServer,
    Result<super::Published, crate::protocol::RpcError>,
) {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use wiremock::{
        Mock,
        matchers::{method, path_regex},
    };

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!call:example.org");
    let power = json!({
        "type": "m.room.power_levels", "state_key": "", "event_id": "$power",
        "sender": client.user_id().unwrap(), "origin_server_ts": 1,
        "content": {"users_default": users_default, "state_default": 50}
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_state_event(
                Raw::new(&power)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"/state/m\.rtc\.slot/.*"))
        .respond_with(slot)
        .mount(server.server())
        .await;

    let session = crate::test_support::session_for(&server, room.client()).await;
    let mut own = member(CallMode::Matrix2, 1, &[]);
    own.user_id = client.user_id().unwrap().to_owned();
    own.device_id = Some(client.device_id().unwrap().to_owned());
    own.member_id = Some("member".to_owned());
    let published =
        super::publish(&session, &room, &own, "https://sfu.example.org", true, None).await;
    (server, published)
}

async fn published_nothing(server: &MatrixMockServer) -> bool {
    !server
        .received_requests()
        .await
        .unwrap()
        .iter()
        .any(|request| {
            request.method.as_str() == "PUT"
                && (request.url.path().contains("/send/") || request.url.path().contains("/state/"))
        })
}

#[tokio::test]
async fn joining_an_unsupported_slot_does_not_publish_membership() {
    let slot = wiremock::ResponseTemplate::new(200).set_body_json(serde_json::json!({
        "status": "open", "application": {"type": "m.call"},
        "encryption": {"type": "example.unsupported"}
    }));
    let (server, published) = join_without_an_open_slot(100, slot).await;

    assert!(matches!(
        published,
        Err(crate::protocol::RpcError {
            code: crate::protocol::RpcCode::Unsupported,
            ..
        })
    ));
    assert!(published_nothing(&server).await);
}

#[tokio::test]
async fn a_member_who_cannot_open_the_slot_is_denied() {
    let slot = wiremock::ResponseTemplate::new(404).set_body_json(serde_json::json!({
        "errcode": "M_NOT_FOUND", "error": "not found"
    }));
    let (server, published) = join_without_an_open_slot(0, slot).await;

    assert!(matches!(
        published,
        Err(crate::protocol::RpcError {
            code: crate::protocol::RpcCode::Denied,
            ..
        })
    ));
    assert!(published_nothing(&server).await);
}

#[test]
fn every_member_publishes_on_its_own_focus() {
    let oldest = member(CallMode::Compatibility, 1, &["https://old.example.org"]);
    let later = member(CallMode::Compatibility, 2, &["https://later.example.org"]);
    let unfocused = member(CallMode::Compatibility, 3, &[]);

    assert_eq!(member_service(&oldest), Some("https://old.example.org"));
    assert_eq!(member_service(&later), Some("https://later.example.org"));
    assert_eq!(member_service(&unfocused), None);
}

#[test]
fn own_liveness_requires_the_current_generation() {
    let mut own = member(CallMode::Matrix2, 1, &["https://sfu.example.org"]);
    own.member_id = Some("current".to_owned());
    own.identity = "current-identity".to_owned();
    let mut stale = own.clone();
    stale.member_id = Some("stale".to_owned());
    stale.identity = "stale-identity".to_owned();
    assert!(!own_is_present(&[stale], &own));

    let mut current = own.clone();
    current.identity = "different-grant-identity".to_owned();
    assert!(own_is_present(&[current], &own));
}

#[tokio::test]
async fn pending_key_with_a_custom_membership_id_is_emitted() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let parsed_room_id = room_id!("!call:example.org");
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
            "foci_preferred": [{"type":"livekit", "livekit_service_url":"https://sfu.example.org", "livekit_alias":parsed_room_id}]
        }
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(parsed_room_id).add_state_event(
                Raw::new(&event)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;
    let members = super::membership::active_members(&room).await;
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].member_id.as_deref(), Some("custom-membership"));

    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let pending = |index, id: Option<&str>| super::PendingKey {
        sender: owned_user_id!("@user:example.org"),
        device: owned_device_id!("DEVICE"),
        key: key(index, &[index; 16], id, 1),
        received: crate::now_ms(),
        reported: false,
    };
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        members,
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );
    state.pending_keys = vec![pending(3, Some("custom-membership"))];

    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { identity, key_index: 3, own: false, .. })
            if identity == "@user:example.org:DEVICE"
    ));
    assert!(state.pending_keys.is_empty());

    state.pending_keys.push(pending(4, Some("a-random-uuid")));
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert!(
        matches!(
            events.try_recv(),
            Ok(crate::protocol::CoreEvent::CallEncryptionKey { key_index: 4, .. })
        ),
        "element call sends a random member id with a legacy membership id"
    );
    assert!(state.pending_keys.is_empty());

    state.pending_keys.push(pending(5, None));
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey {
            key_index: 5,
            own: false,
            ..
        })
    ));

    let mut sticky = member(CallMode::Matrix2, 1, &["https://sfu.example.org"]);
    sticky.member_id = Some("sticky-member".to_owned());
    state.members = vec![sticky];
    state.pending_keys.push(pending(6, None));
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert_eq!(
        events.try_recv().unwrap_err(),
        tokio::sync::mpsc::error::TryRecvError::Empty
    );
}

#[tokio::test]
async fn an_oldest_membership_peers_key_is_emitted_on_its_own_focus() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let parsed_room_id = room_id!("!call:example.org");
    let now = crate::now_ms();
    let event = json!({
        "type": "org.matrix.msc3401.call.member",
        "state_key": "_@peer:remote.example.org_PEERDEVICE_m.call",
        "sender": "@peer:remote.example.org", "event_id": "$peer",
        "origin_server_ts": now - 5_000,
        "content": {
            "application": "m.call", "call_id": "", "scope": "m.room",
            "device_id": "PEERDEVICE", "membershipID": "@peer:remote.example.org:PEERDEVICE",
            "created_ts": now - 5_000, "expires": 14_400_000, "m.call.intent": "video",
            "focus_active": {"type":"livekit", "focus_selection":"oldest_membership"},
            "foci_preferred": [{"type":"livekit", "livekit_service_url":"https://sfu.remote.example.org", "livekit_alias":parsed_room_id}]
        }
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(parsed_room_id).add_state_event(
                Raw::new(&event)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;
    let mut members = super::membership::active_members(&room).await;
    assert_eq!(members.len(), 1);
    members.push(member(
        CallMode::Compatibility,
        now,
        &["https://sfu.example.org"],
    ));

    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let mut state = State {
        own: member(CallMode::Compatibility, now, &["https://sfu.example.org"]),
        sticky: super::StickyMemberships::default(),
        members,
        emitted_members: None,
        backends: BTreeMap::new(),
        backend_aliases: BTreeMap::new(),
        latest_keys: HashMap::new(),
        member_first_seen: HashMap::new(),
        silent_reported: HashSet::new(),
        unverified_devices: HashSet::new(),
        rotation_due_ms: None,
        pending_keys: vec![super::PendingKey {
            sender: owned_user_id!("@peer:remote.example.org"),
            device: owned_device_id!("PEERDEVICE"),
            key: key(
                1,
                &[1; 16],
                Some("@peer:remote.example.org:PEERDEVICE"),
                now,
            ),
            received: now,
            reported: false,
        }],
        distributor: None,
        own_observed: false,
        revision: 0,
        intent: None,
        slot_closed: false,
        removed: false,
        slot_checked_ms: 0,
    };

    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    let expected = backend_id(&room_id, "https://sfu.remote.example.org");
    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { identity, key_index: 1, own: false, backend_id: Some(id), .. })
            if identity == "@peer:remote.example.org:PEERDEVICE" && id == expected
    ));
    assert!(state.pending_keys.is_empty());
}

#[tokio::test]
async fn a_key_whose_member_has_not_resolved_waits_for_the_roster() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        Vec::new(),
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );
    state.pending_keys = vec![super::PendingKey {
        sender: owned_user_id!("@user:example.org"),
        device: owned_device_id!("DEVICE"),
        key: key(1, &[1; 16], None, 1),
        received: crate::now_ms() - super::UNRESOLVED_KEY_REPORT_MS,
        reported: false,
    }];

    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    assert_eq!(state.pending_keys.len(), 1);
    assert!(state.pending_keys[0].reported);
    assert_eq!(
        super::unresolved_reason(&state.pending_keys[0], &state.members),
        "no membership for the sending device"
    );
    assert_eq!(
        events.try_recv().unwrap_err(),
        tokio::sync::mpsc::error::TryRecvError::Empty
    );
}

#[tokio::test]
async fn an_element_call_focus_without_an_alias_still_counts() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let parsed_room_id = room_id!("!call:example.org");
    let now = crate::now_ms();
    let event = json!({
        "type": "org.matrix.msc3401.call.member",
        "state_key": "_@peer:remote.example.org_PEERDEVICE_m.call",
        "sender": "@peer:remote.example.org", "event_id": "$peer",
        "origin_server_ts": now - 5_000,
        "content": {
            "application": "m.call", "call_id": "", "scope": "m.room",
            "device_id": "PEERDEVICE", "membershipID": "@peer:remote.example.org:PEERDEVICE",
            "created_ts": now - 5_000, "expires": 14_400_000, "m.call.intent": "video",
            "focus_active": {"type":"livekit", "focus_selection":"oldest_membership"},
            "foci_preferred": [{"type":"livekit", "livekit_service_url":"https://sfu.remote.example.org"}]
        }
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(parsed_room_id).add_state_event(
                Raw::new(&event)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;
    let members = super::membership::active_members(&room).await;
    assert_eq!(members.len(), 1);
    assert_eq!(
        members[0].foci,
        vec!["https://sfu.remote.example.org".to_owned()]
    );
}

async fn refresh_fixture(
    created_ts: u64,
    observed: bool,
) -> (
    SignedIn,
    tokio::sync::mpsc::UnboundedReceiver<crate::protocol::CoreEvent>,
    matrix_sdk::Room,
    parking_lot::Mutex<State>,
) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = owned_room_id!("!call:example.org");
    server.sync_joined_room(&client, &room_id).await;
    let room = client.get_room(&room_id).unwrap();
    let (core, events) = crate::test_support::signed_in_core(&server, client).await;
    let session = core.signed_in().unwrap();
    let mut own = member(
        CallMode::Compatibility,
        created_ts,
        &["https://focus.example.org"],
    );
    own.user_id = session.client().user_id().unwrap().to_owned();
    own.device_id = Some(session.client().device_id().unwrap().to_owned());
    own.identity = format!("{}:{}", own.user_id, own.own_device_id());
    let id = backend_id(&room_id, "https://focus.example.org");
    let mut backends = BTreeMap::new();
    backends.insert(
        id.clone(),
        CallBackendView {
            id,
            url: "wss://focus.example.org".to_owned(),
            jwt: "token".to_owned(),
            identity: own.identity.clone(),
        },
    );
    (
        session,
        events,
        room,
        parking_lot::Mutex::new(State {
            own,
            sticky: super::StickyMemberships::default(),
            members: Vec::new(),
            emitted_members: None,
            backends,
            backend_aliases: BTreeMap::new(),
            pending_keys: Vec::new(),
            latest_keys: HashMap::new(),
            member_first_seen: HashMap::new(),
            silent_reported: HashSet::new(),
            unverified_devices: HashSet::new(),
            rotation_due_ms: None,
            distributor: None,
            own_observed: observed,
            revision: 0,
            intent: None,
            slot_closed: false,
            removed: false,
            slot_checked_ms: 0,
        }),
    )
}

#[tokio::test]
async fn refresh_rejoins_when_an_observed_membership_disappears() {
    let (core, _events, room, state) = refresh_fixture(crate::now_ms(), true).await;
    assert_eq!(
        refresh(&core, CallSessionId(1), &room, &state).await,
        Refreshed::Absent
    );
}

#[tokio::test]
async fn sdk_redaction_removes_sticky_membership_and_wakes_the_call() {
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = server
        .sync_joined_room(&client, room_id!("!call:example.org"))
        .await;
    let state = Arc::new(parking_lot::Mutex::new(State::new(
        member(CallMode::Matrix2, 100, &[]),
        Vec::new(),
        super::StickyMemberships::default(),
        &room.room_id().to_owned(),
        false,
        None,
    )));
    let event = json!({
        "type":"m.rtc.member", "event_id":"$member", "sender":"@user:example.org",
        "origin_server_ts":100, "sticky":{"duration_ms":60000},
        "content":{"sticky_key":"member", "slot_id":"m.call#room", "application":{"type":"m.call"},
            "member":{"id":"member", "membership":"join"}}
    });
    assert!(state.lock().sticky.apply(&event, 100));
    let wake = Arc::new(tokio::sync::Notify::new());
    let _guard = super::watch_redactions(
        &client,
        &room.room_id().to_owned(),
        state.clone(),
        wake.clone(),
    );
    server.sync_room(&client, JoinedRoomBuilder::new(room.room_id()).add_timeline_event(
        Raw::new(&json!({
            "type":"m.room.redaction", "event_id":"$redaction", "sender":"@moderator:example.org",
            "origin_server_ts":200, "redacts":"$member", "content":{"redacts":"$member"}
        })).unwrap().cast_unchecked::<ruma::events::AnySyncTimelineEvent>()
    )).await;
    tokio::time::timeout(std::time::Duration::from_secs(1), wake.notified())
        .await
        .unwrap();
    assert_eq!(state.lock().sticky.members(200), Vec::<CallMember>::new());
    assert!(!state.lock().removed);

    state.lock().own.event_id = Some(event_id!("$own").to_owned());
    server.sync_room(&client, JoinedRoomBuilder::new(room.room_id()).add_timeline_event(
        Raw::new(&json!({
            "type":"m.room.redaction", "event_id":"$kick", "sender":"@moderator:example.org",
            "origin_server_ts":300, "redacts":"$own", "content":{"redacts":"$own"}
        })).unwrap().cast_unchecked::<ruma::events::AnySyncTimelineEvent>()
    )).await;
    tokio::time::timeout(std::time::Duration::from_secs(1), wake.notified())
        .await
        .unwrap();
    assert!(state.lock().removed);
}

#[tokio::test]
async fn a_moderator_removing_our_membership_ends_the_call() {
    let (core, _events, room, state) = refresh_fixture(crate::now_ms(), true).await;
    state.lock().removed = true;
    assert_eq!(
        refresh(&core, CallSessionId(1), &room, &state).await,
        Refreshed::Removed
    );
}

#[tokio::test]
async fn members_in_the_specified_slot_are_not_in_an_element_call() {
    let (core, _events, room, state) = refresh_fixture(crate::now_ms(), true).await;
    let now = crate::now_ms();
    let own = {
        let mut state = state.lock();
        for (id, sender) in [
            ("own", state.own.user_id.to_string()),
            ("peer", "@peer:example.org".to_owned()),
        ] {
            assert!(state.sticky.apply(
                &serde_json::json!({
                    "type":"m.rtc.member", "event_id":format!("${id}"), "sender":sender,
                    "origin_server_ts":now, "sticky":{"duration_ms":60_000},
                    "content":{"sticky_key":id, "slot_id":"m.call#room", "application":{"type":"m.call"},
                        "member":{"id":id, "membership":"join"}}
                }),
                now
            ));
        }
        state.own.member_id = Some("own".to_owned());
        state.own.clone()
    };
    assert_eq!(
        refresh(&core, CallSessionId(1), &room, &state).await,
        Refreshed::Absent,
        "a legacy call reads only state events"
    );

    state.lock().own = CallMember {
        mode: CallMode::Matrix2,
        slot: SLOT_ID,
        ..own
    };
    let (members, _) = super::current_members(&room, &state).await.unwrap();
    let ids: HashSet<_> = members
        .iter()
        .filter_map(|member| member.member_id.as_deref())
        .collect();
    assert_eq!(ids, HashSet::from(["own", "peer"]));
}

#[tokio::test]
async fn an_element_call_shows_members_of_both_formats() {
    use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
    use matrix_sdk_test::JoinedRoomBuilder;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let now = crate::now_ms();
    let legacy = serde_json::json!({
        "type": "org.matrix.msc3401.call.member",
        "state_key": "_@legacy:example.org_PHONE_m.call",
        "sender": "@legacy:example.org", "event_id": "$legacy", "origin_server_ts": now,
        "content": {
            "application": "m.call", "call_id": "", "scope": "m.room",
            "device_id": "PHONE", "created_ts": now, "expires": 14_400_000,
            "focus_active": {"type":"livekit", "focus_selection":"multi_sfu"},
            "foci_preferred": [{"type":"livekit", "url":"wss://sfu.example.org"}]
        }
    });
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id!("!call:example.org")).add_state_event(
                Raw::new(&legacy)
                    .unwrap()
                    .cast_unchecked::<AnySyncStateEvent>(),
            ),
        )
        .await;
    for mode in [CallMode::Compatibility, CallMode::Matrix2] {
        let own = CallMember {
            slot: LEGACY_SLOT_ID,
            ..member(mode, now, &["wss://sfu.example.org"])
        };
        let mut sticky = super::StickyMemberships::default();
        assert!(sticky.apply(
            &serde_json::json!({
                "type":"m.rtc.member", "event_id":"$sticky", "sender":"@sticky:example.org",
                "origin_server_ts":now, "sticky":{"duration_ms":60_000},
                "content":{"sticky_key":"id", "slot_id":"m.call#ROOM", "application":{"type":"m.call"},
                    "member":{"id":"id", "membership":"join"}}
            }),
            now
        ));
        let state = parking_lot::Mutex::new(State::new(
            own,
            Vec::new(),
            sticky,
            &room.room_id().to_owned(),
            false,
            None,
        ));

        let (members, _) = super::current_members(&room, &state).await.unwrap();

        let users: HashSet<_> = members
            .iter()
            .map(|member| member.user_id.as_str())
            .collect();
        assert_eq!(
            users,
            HashSet::from([
                "@legacy:example.org",
                "@sticky:example.org",
                "@user:example.org"
            ]),
            "{mode:?}"
        );
    }
}

fn sticky_join(user: &ruma::UserId, id: &str, slot: &str) -> serde_json::Value {
    serde_json::json!({
        "type":"m.rtc.member", "event_id":format!("${id}"), "sender":user,
        "origin_server_ts":crate::now_ms(), "sticky":{"duration_ms":60_000},
        "content":{"sticky_key":id, "slot_id":slot, "application":{"type":"m.call"},
            "member":{"id":id, "membership":"join", "device_id":"LAPTOP"}}
    })
}

async fn sync_state(
    server: &MatrixMockServer,
    client: &matrix_sdk::Client,
    events: Vec<serde_json::Value>,
) -> matrix_sdk::Room {
    use matrix_sdk::ruma::serde::Raw;

    let builder = events.iter().fold(
        matrix_sdk_test::JoinedRoomBuilder::new(room_id!("!call:example.org")),
        |builder, event| builder.add_state_event(Raw::new(event).unwrap().cast_unchecked()),
    );
    server.sync_room(client, builder).await
}

#[tokio::test]
async fn our_other_device_in_the_call_does_not_hide_this_one() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let now = crate::now_ms();
    let user = client.user_id().unwrap().to_owned();
    let device = client.device_id().unwrap().to_owned();
    let own = CallMember {
        user_id: user.clone(),
        device_id: Some(device.clone()),
        member_id: Some(format!("{user}:{device}")),
        ..member(CallMode::Compatibility, now, &["https://focus.example.org"])
    };
    let room = sync_state(
        &server,
        &client,
        vec![serde_json::json!({
            "type": "org.matrix.msc3401.call.member", "sender": user, "event_id": "$phone",
            "state_key": format!("_{user}_{device}_m.call"), "origin_server_ts": now,
            "content": super::super::content::content_at(
                &owned_room_id!("!call:example.org"), &own, None, now
            ),
        })],
    )
    .await;
    let mut sticky = super::StickyMemberships::default();
    let mut laptop = sticky_join(&user, "laptop", LEGACY_SLOT_ID);
    laptop["content"]["member"]
        .as_object_mut()
        .unwrap()
        .remove("device_id");
    assert!(sticky.apply(&laptop, now));
    let state = parking_lot::Mutex::new(State::new(
        own,
        Vec::new(),
        sticky,
        &room.room_id().to_owned(),
        false,
        None,
    ));

    let (members, _) = super::current_members(&room, &state).await.unwrap();

    assert!(state.lock().own_observed);
    assert_eq!(members.len(), 2);
}

#[tokio::test]
async fn our_membership_event_is_known_without_a_device_claim() {
    let (_core, _events, room, state) = refresh_fixture(crate::now_ms(), false).await;
    let user = state.lock().own.user_id.clone();
    {
        let mut state = state.lock();
        state.own = CallMember {
            mode: CallMode::Matrix2,
            slot: SLOT_ID,
            member_id: Some("own".to_owned()),
            ..state.own.clone()
        };
        assert!(
            state
                .sticky
                .apply(&sticky_join(&user, "own", SLOT_ID), crate::now_ms())
        );
    }

    let (_, own) = super::current_members(&room, &state).await.unwrap();

    assert_eq!(own.event_id.as_deref(), Some(event_id!("$own")));
}

#[tokio::test]
async fn a_closed_slot_empties_a_compatibility_call_without_ending_it() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = sync_state(
        &server,
        &client,
        vec![serde_json::json!({
            "type": "org.matrix.msc4143.rtc.slot", "sender": "@admin:example.org",
            "event_id": "$slot", "state_key": LEGACY_SLOT_ID, "origin_server_ts": 1,
            "content": {"status": "closed"},
        })],
    )
    .await;
    wiremock::Mock::given(wiremock::matchers::path_regex(r"/state/m\.rtc\.slot/.*"))
        .respond_with(
            wiremock::ResponseTemplate::new(404).set_body_json(serde_json::json!({
                "errcode": "M_NOT_FOUND", "error": "not found"
            })),
        )
        .mount(server.server())
        .await;
    let mut sticky = super::StickyMemberships::default();
    let peer = ruma::owned_user_id!("@peer:example.org");
    let now = crate::now_ms();
    assert!(sticky.apply(&sticky_join(&peer, "peer", LEGACY_SLOT_ID), now));
    let state = parking_lot::Mutex::new(State::new(
        member(CallMode::Compatibility, now, &["https://focus.example.org"]),
        Vec::new(),
        sticky,
        &room.room_id().to_owned(),
        false,
        None,
    ));

    super::recheck_slot(&room, &state).await;

    assert!(!state.lock().left_because_slot_closed());
    let (members, _) = super::current_members(&room, &state).await.unwrap();
    assert!(!members.iter().any(|member| member.user_id == peer));
}

#[tokio::test]
async fn refresh_allows_a_recent_unobserved_membership() {
    let (core, _events, room, state) = refresh_fixture(crate::now_ms(), false).await;
    assert_eq!(
        refresh(&core, CallSessionId(1), &room, &state).await,
        Refreshed::Current
    );
}

#[tokio::test]
async fn refresh_stops_when_an_unobserved_membership_is_old() {
    let (core, _events, room, state) =
        refresh_fixture(crate::now_ms().saturating_sub(30_001), false).await;
    assert_eq!(
        refresh(&core, CallSessionId(1), &room, &state).await,
        Refreshed::Ended
    );
}

#[tokio::test]
async fn a_slot_closed_midcall_ends_the_call_instead_of_failing_it() {
    let (core, _events, room, state) = refresh_fixture(crate::now_ms(), false).await;
    state.lock().own.mode = CallMode::Matrix2;
    state.lock().slot_checked_ms = crate::now_ms();
    state.lock().slot_closed = true;
    assert_eq!(
        refresh(&core, CallSessionId(1), &room, &state).await,
        Refreshed::SlotClosed
    );
}

#[tokio::test]
async fn schedule_hangup_does_not_write_when_delayed_events_are_unsupported() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    server
        .mock_room_send_state()
        .ok(event_id!("$left"))
        .mount()
        .await;
    let sync_service = Arc::new(SyncService::builder(client.clone()).build().await.unwrap());
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
    crate::test_support::set_session(
        &core,
        Some(Session {
            account_id: "test".to_owned(),
            client: client.clone(),
            sync_service,
            homeserver: server.server().uri(),
            state: Arc::default(),
        }),
    );
    let session = core.signed_in().unwrap();
    let state_key = super::super::membership_state_key(
        client.user_id().unwrap(),
        client.device_id().unwrap(),
        "",
    );

    assert!(
        session
            .schedule_hangup(&owned_room_id!("!call:example.org"), &state_key)
            .await
            .is_none()
    );

    let requests = server.server().received_requests().await.unwrap();
    assert!(
        !requests
            .iter()
            .any(|request| { request.url.path().contains("/delayed_event/") })
    );
}

async fn delayed_leave_fixture() -> (MatrixMockServer, SignedIn, matrix_sdk::Room) {
    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4140", true)
        .ok()
        .mount()
        .await;
    server.mock_room_state_encryption().plain().mount().await;
    let client = server.client_builder().no_server_versions().build().await;
    let room = server
        .sync_joined_room(&client, room_id!("!call:example.org"))
        .await;
    let session = crate::test_support::session_for(&server, client).await;
    (server, session, room)
}

#[tokio::test]
async fn a_delayed_leave_the_server_already_sent_is_reported_gone() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, ResponseTemplate};

    let (server, session, _room) = delayed_leave_fixture().await;
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/org.matrix.msc4140/delayed_events/fired/restart",
        ))
        .respond_with(ResponseTemplate::new(404).set_body_json(
            serde_json::json!({"errcode": "M_NOT_FOUND", "error": "Delayed event not found"}),
        ))
        .mount(server.server())
        .await;

    assert_eq!(
        session.postpone_hangup("fired").await,
        super::super::Postponed::Gone
    );
}

#[tokio::test]
async fn a_finalised_delayed_leave_is_reported_gone() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, ResponseTemplate};

    let (server, session, _room) = delayed_leave_fixture().await;
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/org.matrix.msc4140/delayed_events/fired/restart",
        ))
        .respond_with(ResponseTemplate::new(409).set_body_json(
            serde_json::json!({"errcode": "M_UNKNOWN", "error": "Delayed event was already sent"}),
        ))
        .mount(server.server())
        .await;

    assert_eq!(
        session.postpone_hangup("fired").await,
        super::super::Postponed::Gone
    );
}

#[tokio::test]
async fn renewal_checks_that_the_delayed_leave_is_still_pending() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, ResponseTemplate};

    let (server, session, _room) = delayed_leave_fixture().await;
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/org.matrix.msc4140/delayed_events/fired/restart",
        ))
        .respond_with(ResponseTemplate::new(404).set_body_json(
            serde_json::json!({"errcode": "M_NOT_FOUND", "error": "Delayed event not found"}),
        ))
        .expect(1)
        .mount(server.server())
        .await;
    let delay = Mutex::new(super::super::DelayState::Armed("fired".to_owned()));
    assert_eq!(
        super::protect_membership_renewal(&session, &delay).await,
        super::super::Postponed::Gone
    );
    assert!(matches!(
        *delay.lock().await,
        super::super::DelayState::Lost
    ));
}

#[tokio::test]
async fn a_lost_delayed_leave_is_scheduled_again_once() {
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (server, session, room) = delayed_leave_fixture().await;
    Mock::given(method("PUT"))
        .and(path_regex(r"/rooms/.*/delayed_event/m\.rtc\.member/.*"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"delay_id":"new"})),
        )
        .expect(1)
        .mount(server.server())
        .await;
    let mut own = member(CallMode::Matrix2, 1, &[]);
    own.member_id = Some("member".to_owned());
    let delay = Mutex::new(super::super::DelayState::Lost);

    super::restore_hangup(&session, &room, &own, &delay).await;
    super::restore_hangup(&session, &room, &own, &delay).await;

    assert!(matches!(&*delay.lock().await, super::super::DelayState::Armed(id) if id == "new"));
}

#[tokio::test]
async fn refreshing_a_delayed_leave_cancels_the_old_event_and_respects_hangup() {
    use wiremock::matchers::{method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (server, session, room) = delayed_leave_fixture().await;
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/org.matrix.msc4140/delayed_events/old/cancel",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("PUT"))
        .and(path_regex(r"/rooms/.*/delayed_event/m\.rtc\.member/.*"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"delay_id":"new"})),
        )
        .expect(1)
        .mount(server.server())
        .await;
    let mut own = member(CallMode::Matrix2, 1, &[]);
    own.member_id = Some("member".to_owned());
    let delay = super::super::DelayState::shared(Some("old".to_owned()));
    super::refresh_encrypted_hangup(session.clone(), room.clone(), own.clone(), delay.clone())
        .await;
    assert!(matches!(&*delay.lock().await, super::super::DelayState::Armed(id) if id == "new"));
    *delay.lock().await = super::super::DelayState::Left;
    super::refresh_encrypted_hangup(session, room, own, delay.clone()).await;
    assert!(matches!(
        *delay.lock().await,
        super::super::DelayState::Left
    ));
}

#[tokio::test]
async fn a_screen_share_update_after_hangup_does_not_republish_the_membership() {
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (server, _session, room) = delayed_leave_fixture().await;
    Mock::given(method("PUT"))
        .and(path_regex(r"/rooms/.*/state/.*call\.member/.*"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"event_id":"$member"})),
        )
        .expect(1)
        .mount(server.server())
        .await;
    let state = parking_lot::Mutex::new(State::new(
        member(CallMode::Compatibility, 1, &["https://focus.example.org"]),
        Vec::new(),
        super::StickyMemberships::default(),
        &room.room_id().to_owned(),
        false,
        None,
    ));
    let delay = super::super::DelayState::shared(None);
    super::update_own(&room, &state, &delay, super::OwnUpdate::ScreenSharing(true))
        .await
        .unwrap();
    *delay.lock().await = super::super::DelayState::Left;
    super::update_own(
        &room,
        &state,
        &delay,
        super::OwnUpdate::ScreenSharing(false),
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn turning_the_camera_on_updates_the_membership_intent() {
    use crate::protocol::CallIntent;
    use wiremock::matchers::{body_partial_json, method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (server, _session, room) = delayed_leave_fixture().await;
    Mock::given(method("PUT"))
        .and(path_regex(r"/rooms/.*/send/m\.rtc\.member/.*"))
        .and(body_partial_json(serde_json::json!({
            "application": {"type": "m.call", "intent": "m.video"}
        })))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"event_id":"$member"})),
        )
        .expect(1)
        .mount(server.server())
        .await;
    let mut own = member(CallMode::Matrix2, 1, &["wss://focus.example.org"]);
    own.member_id = Some("member".to_owned());
    let state = parking_lot::Mutex::new(State::new(
        own,
        Vec::new(),
        super::StickyMemberships::default(),
        &room.room_id().to_owned(),
        false,
        Some(CallIntent::Audio),
    ));
    let delay = super::super::DelayState::shared(None);
    for _ in 0..2 {
        super::update_own(
            &room,
            &state,
            &delay,
            super::OwnUpdate::Intent(Some(CallIntent::Video)),
        )
        .await
        .unwrap();
    }
}

async fn focus_fixture(
    can_publish: bool,
) -> (
    MatrixMockServer,
    wiremock::MockServer,
    matrix_sdk::Room,
    CallMember,
    CallMember,
    parking_lot::Mutex<State>,
) {
    use wiremock::matchers::{method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    server.mock_room_state_encryption().plain().mount().await;
    let client = server
        .client_builder()
        .on_builder(|builder| builder.disable_well_known_lookup(true))
        .build()
        .await;
    let room_id = owned_room_id!("!call:example.org");
    server.sync_joined_room(&client, &room_id).await;
    let room = client.get_room(&room_id).unwrap();
    server
        .mock_room_send_state()
        .ok(event_id!("$moved"))
        .mount()
        .await;
    Mock::given(method("POST"))
        .and(path_regex(r"/openid/request_token$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "access_token": "openid", "token_type": "Bearer",
            "matrix_server_name": "example.org", "expires_in": 3600,
        })))
        .mount(server.server())
        .await;

    let mut own = member(CallMode::Compatibility, 5, &["https://old.example.org"]);
    own.user_id = client.user_id().unwrap().to_owned();
    own.device_id = Some(client.device_id().unwrap().to_owned());
    own.identity = format!("{}:{}", own.user_id, own.own_device_id());
    own.member_id = Some(own.identity.clone());

    let sfu = wiremock::MockServer::start().await;
    let claims = serde_json::json!({
        "sub": own.identity, "video": {"room": "r", "canPublish": can_publish},
    });
    let jwt = format!(
        "x.{}.x",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string())
    );
    Mock::given(method("POST"))
        .and(path("/sfu/get"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(serde_json::json!({"url": "wss://oldest.example.org", "jwt": jwt})),
        )
        .mount(&sfu)
        .await;

    let oldest = CallMember {
        user_id: owned_user_id!("@oldest:example.org"),
        identity: "@oldest:example.org:DEVICE".to_owned(),
        ..member(CallMode::Compatibility, 1, &[&sfu.uri()])
    };
    let state = parking_lot::Mutex::new(State::new(
        own.clone(),
        Vec::new(),
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    ));
    (server, sfu, room, own, oldest, state)
}

#[tokio::test]
async fn rejoining_a_call_resumes_sync_after_a_background_leave() {
    use matrix_sdk_ui::sync_service::State as SyncState;
    use std::time::Duration;

    let (server, sfu, room, _, _, _) = focus_fixture(true).await;
    server
        .mock_sliding_sync()
        .with_delay(Duration::from_secs(1))
        .ok_json(serde_json::json!({"pos": "p", "lists": {}, "rooms": {}}))
        .mount()
        .await;
    server
        .mock_room_send()
        .ok(event_id!("$invite"))
        .mount()
        .await;
    let client = room.client();
    let sync_service = Arc::new(SyncService::builder(client.clone()).build().await.unwrap());
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
    crate::test_support::set_session(
        &core,
        Some(Session {
            account_id: "test".to_owned(),
            client,
            sync_service: sync_service.clone(),
            homeserver: server.server().uri(),
            state: Arc::default(),
        }),
    );
    let session = core.signed_in().unwrap();
    core.apply_app_activity(true).await;
    let first = session
        .join_call(
            room.room_id().to_owned(),
            Some(sfu.uri()),
            Some(CallMode::Compatibility),
            None,
        )
        .await
        .unwrap();

    core.set_app_active(false);
    core.apply_app_activity(false).await;
    session.leave_call(first.session).await.unwrap();
    assert!(matches!(sync_service.state().get(), SyncState::Idle));
    assert!(core.activity.sync_suspended());

    let second = session
        .join_call(
            room.room_id().to_owned(),
            Some(sfu.uri()),
            Some(CallMode::Compatibility),
            None,
        )
        .await
        .unwrap();

    assert!(matches!(sync_service.state().get(), SyncState::Running));
    assert!(!core.activity.sync_suspended());
    assert!(!core.activity.app_active());

    core.update_network_conditions(false, true).await;
    sync_service.stop().await;
    core.update_network_conditions(true, true).await;
    assert!(matches!(sync_service.state().get(), SyncState::Running));

    session.leave_call(second.session).await.unwrap();
    assert!(matches!(sync_service.state().get(), SyncState::Idle));
}

async fn join_on_an_sfu_url_only_homeserver(
    subject: impl Fn(&ruma::UserId, &str) -> String,
) -> (
    MatrixMockServer,
    Arc<Core>,
    String,
    Result<crate::api::calls::JoinOk, crate::protocol::RpcError>,
) {
    use std::time::Duration;
    use wiremock::matchers::{body_partial_json, method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (server, _sfu, room, _, _, _) = focus_fixture(true).await;
    server
        .mock_sliding_sync()
        .with_delay(Duration::from_secs(1))
        .ok_json(serde_json::json!({"pos": "p", "lists": {}, "rooms": {}}))
        .mount()
        .await;
    server
        .mock_room_send()
        .ok(event_id!("$invite"))
        .mount()
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"/rtc/transports$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "rtc_transports": [{"type": "livekit", "url": "wss://sfu.example.org"}],
        })))
        .mount(server.server())
        .await;
    let client = room.client();
    let user_id = client.user_id().unwrap().to_owned();
    let member_id = format!("{user_id}:{}", client.device_id().unwrap());
    let jwt = token(&subject(&user_id, &member_id), "r");
    Mock::given(method("POST"))
        .and(path(GET_TOKEN))
        .and(body_partial_json(serde_json::json!({
            "url": "wss://sfu.example.org", "room_id": room.room_id(),
            "slot_id": "m.call#ROOM", "member_id": member_id,
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"jwt": jwt})))
        .expect(1)
        .mount(server.server())
        .await;
    let (core, _events) = crate::test_support::signed_in_core(&server, client).await;
    let session = core.signed_in().unwrap();
    let joined = session
        .join_call(
            room.room_id().to_owned(),
            None,
            Some(CallMode::Compatibility),
            None,
        )
        .await;
    (server, core, member_id, joined)
}

#[tokio::test]
async fn a_homeserver_with_only_an_sfu_url_is_joined_through_get_token() {
    let (server, core, member_id, joined) =
        join_on_an_sfu_url_only_homeserver(super::membership::hashed_identity).await;
    let session = core.signed_in().unwrap();
    let joined = joined.unwrap();
    assert_eq!(joined.url, "wss://sfu.example.org");

    let membership = server
        .server()
        .received_requests()
        .await
        .unwrap()
        .into_iter()
        .filter(|request| {
            request.method.as_str() == "PUT"
                && request
                    .url
                    .path()
                    .contains("/state/org.matrix.msc3401.call.member/")
        })
        .map(|request| serde_json::from_slice::<serde_json::Value>(&request.body).unwrap())
        .find(|body| body.get("foci_preferred").is_some())
        .unwrap();
    assert_eq!(
        membership["foci_preferred"],
        serde_json::json!([{"type": "livekit", "url": "wss://sfu.example.org"}])
    );
    assert_eq!(membership["membershipID"], member_id.as_str());
    session.leave_call(joined.session).await.unwrap();
}

#[tokio::test]
async fn an_sfu_token_for_another_identity_aborts_the_join() {
    let (_server, _core, _member_id, joined) =
        join_on_an_sfu_url_only_homeserver(|_, _| "someone-else".to_owned()).await;
    let error = joined.unwrap_err();
    assert!(
        format!("{error:?}").contains("identity mismatch"),
        "{error:?}"
    );
}

#[tokio::test]
async fn a_publisher_refused_on_the_calls_focus_moves_to_its_own() {
    let (homeserver, sfu, room, own, _oldest, _state) = focus_fixture(true).await;
    let session = crate::test_support::session_for(&homeserver, room.client()).await;

    let (moved, provision) = super::publish_elsewhere(&session, &room, &own, Some(sfu.uri()), None)
        .await
        .unwrap();

    assert_eq!(moved.foci, vec![sfu.uri()]);
    assert!(provision.can_publish);
    assert_eq!(provision.identity, own.identity);
}

#[tokio::test]
async fn a_matrix2_publisher_moves_to_its_homeservers_sfu_url() {
    use wiremock::matchers::{body_partial_json, method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (homeserver, _sfu, room, mut own, _oldest, _state) = focus_fixture(true).await;
    own.mode = CallMode::Matrix2;
    own.slot = SLOT_ID;
    own.member_id = Some("member".to_owned());
    let hashed = super::membership::hashed_identity(&own.user_id, "member");
    Mock::given(method("GET"))
        .and(path_regex(r"/rtc/transports$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "rtc_transports": [{"type": "m.livekit", "url": "wss://own.example.org"}],
        })))
        .mount(homeserver.server())
        .await;
    Mock::given(method("POST"))
        .and(path(GET_TOKEN))
        .and(body_partial_json(serde_json::json!({
            "url": "wss://own.example.org", "slot_id": "m.call#room", "member_id": "member",
        })))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(serde_json::json!({"jwt": token(&hashed, "r")})),
        )
        .mount(homeserver.server())
        .await;
    Mock::given(method("PUT"))
        .and(path_regex(r"/rooms/.*/send/m\.rtc\.member/"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(serde_json::json!({"event_id": "$moved"})),
        )
        .expect(1)
        .mount(homeserver.server())
        .await;
    let session = crate::test_support::session_for(&homeserver, room.client()).await;

    let (moved, _) = super::publish_elsewhere(&session, &room, &own, None, None)
        .await
        .unwrap();

    assert_eq!(moved.foci, ["wss://own.example.org"]);
    assert_eq!(moved.identity, hashed);
}

#[tokio::test]
async fn an_unusable_focus_is_not_advertised() {
    let (homeserver, sfu, room, own, _oldest, _state) = focus_fixture(false).await;
    let session = crate::test_support::session_for(&homeserver, room.client()).await;

    assert!(
        super::publish_elsewhere(&session, &room, &own, Some(sfu.uri()), None)
            .await
            .is_none()
    );
    let requests = homeserver.server().received_requests().await.unwrap();
    assert!(!requests.iter().any(|request| {
        request.method == wiremock::http::Method::PUT && request.url.path().contains("call.member/")
    }));
}

#[tokio::test]
async fn a_stable_focus_token_is_requested_from_the_homeserver() {
    use wiremock::matchers::{body_partial_json, method, path};
    use wiremock::{Mock, ResponseTemplate};

    let (homeserver, _sfu, room, _own, _oldest, _state) = focus_fixture(true).await;
    let claims = serde_json::json!({"sub":"participant", "video":{"room":"room"}});
    let jwt = format!(
        "x.{}.x",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string())
    );
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/io.element.msc4195/rtc/livekit/get_token",
        ))
        .and(body_partial_json(serde_json::json!({
            "url":"wss://focus.example.org", "server_name":"remote.example.org",
            "room_id":room.room_id(), "slot_id":"m.call#room", "member_id":"member",
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"jwt":jwt})))
        .expect(1)
        .mount(homeserver.server())
        .await;
    let provision = super::sfu::provision_from_homeserver(
        &room,
        "wss://focus.example.org",
        Some(matrix_sdk::ruma::server_name!("remote.example.org")),
        "m.call#room",
        "member",
    )
    .await
    .unwrap();
    assert_eq!(provision.identity, "participant");
    assert_eq!(provision.url, "wss://focus.example.org");
}

#[tokio::test]
async fn a_state_event_call_subscribes_to_another_focus_under_its_publishing_identity() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    let (_homeserver, _sfu, room, own, _oldest, _state) = focus_fixture(true).await;
    let jwt = |sub: &str| {
        let claims = serde_json::json!({"sub": sub, "video": {"room": "r"}});
        format!(
            "x.{}.x",
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string())
        )
    };
    let focus = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/sfu/get"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            serde_json::json!({"url": "wss://remote.example.org", "jwt": jwt(&own.identity)}),
        ))
        .mount(&focus)
        .await;
    Mock::given(method("POST"))
        .and(path("/get_token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            serde_json::json!({"url": "wss://remote.example.org", "jwt": jwt("hashed")}),
        ))
        .expect(0)
        .mount(&focus)
        .await;

    let provisioned = super::provision_focus(&room, &own, &focus.uri(), None)
        .await
        .unwrap();

    assert_eq!(provisioned.identity, own.identity);
}

#[tokio::test]
async fn a_remote_focus_cannot_change_the_participant_identity() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    let (_homeserver, _sfu, room, own, _oldest, state) = focus_fixture(true).await;
    let claims = serde_json::json!({"sub": "different", "video": {"room": "r"}});
    let jwt = format!(
        "x.{}.x",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string())
    );
    let focus = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/sfu/get"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(serde_json::json!({"url": "wss://remote.example.org", "jwt": jwt})),
        )
        .mount(&focus)
        .await;
    let (core, _events) = test_session().await;
    super::provision_missing(
        &core,
        CallSessionId(1),
        &room,
        &state,
        &own,
        vec![("remote".to_owned(), focus.uri(), None)],
    )
    .await;
    assert!(!state.lock().backends.contains_key("remote"));
}

#[tokio::test]
async fn an_sfu_focus_token_comes_from_the_homeserver_and_a_shared_room_is_not_joined_twice() {
    use wiremock::matchers::{body_partial_json, method, path};
    use wiremock::{Mock, ResponseTemplate};

    let (homeserver, _sfu, room, mut own, _oldest, state) = focus_fixture(true).await;
    own.mode = CallMode::Compatibility;
    let member_id = own.member_id.clone().unwrap();
    let hashed = super::membership::hashed_identity(&own.user_id, &member_id);
    Mock::given(method("POST"))
        .and(path(GET_TOKEN))
        .and(body_partial_json(serde_json::json!({
            "url": "wss://sfu.example.org", "server_name": "example.org",
            "room_id": room.room_id(), "slot_id": "m.call#ROOM", "member_id": member_id,
        })))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(serde_json::json!({"jwt": token(&hashed, "shared")})),
        )
        .expect(2)
        .mount(homeserver.server())
        .await;
    let publisher = backend_id(&room.room_id().to_owned(), "https://old.example.org");
    state.lock().backends.insert(
        publisher.clone(),
        CallBackendView {
            id: publisher.clone(),
            url: "wss://sfu.example.org/".to_owned(),
            jwt: token(&own.identity, "shared"),
            identity: own.identity.clone(),
        },
    );
    let missing = |id: &str| {
        (
            id.to_owned(),
            "wss://sfu.example.org".to_owned(),
            Some(matrix_sdk::ruma::server_name!("example.org").to_owned()),
        )
    };

    provision_backend(&room, &state, &own, missing("element")).await;
    {
        let state = state.lock();
        assert!(!state.backends.contains_key("element"));
        assert_eq!(state.backend_aliases["element"], publisher);
    }

    state.lock().backends.get_mut(&publisher).unwrap().jwt = token(&own.identity, "elsewhere");
    provision_backend(&room, &state, &own, missing("other")).await;
    assert_eq!(state.lock().backends["other"].identity, hashed);
}

#[tokio::test]
async fn a_member_cannot_redirect_the_token_request_for_another_members_sfu() {
    let (_homeserver, _sfu, room, own, _oldest, _state) = focus_fixture(true).await;
    let url = "wss://sfu.remote.example";
    let on_server = |user: ruma::OwnedUserId, server: ruma::OwnedServerName| CallMember {
        user_id: user,
        focus_servers: [(url.to_owned(), server)].into(),
        ..member(CallMode::Compatibility, 1, &[url])
    };
    let honest = on_server(
        owned_user_id!("@honest:remote.example"),
        ruma::server_name!("remote.example").to_owned(),
    );
    let other = on_server(
        owned_user_id!("@other:other.example"),
        ruma::server_name!("other.example").to_owned(),
    );

    let wanted = super::wanted_backends(&room, &[honest, other], &own);

    let servers: HashSet<_> = wanted
        .values()
        .filter(|(service, _)| service == url)
        .filter_map(|(_, server)| server.as_ref().map(ToString::to_string))
        .collect();
    assert_eq!(
        servers,
        HashSet::from(["remote.example".to_owned(), "other.example".to_owned()])
    );
}

#[tokio::test]
async fn a_focus_cannot_capture_another_members_backend() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, ResponseTemplate};

    let (_homeserver, _sfu, room, own, _oldest, state) = focus_fixture(true).await;
    let jwt = token(&own.identity, "r");
    let focus = wiremock::MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/sfu/get"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(serde_json::json!({"url": "wss://remote.example", "jwt": jwt})),
        )
        .mount(&focus)
        .await;
    state.lock().backends.insert(
        "another-member".to_owned(),
        CallBackendView {
            id: "another-member".to_owned(),
            url: "wss://remote.example".to_owned(),
            jwt: jwt.clone(),
            identity: own.identity.clone(),
        },
    );

    provision_backend(
        &room,
        &state,
        &own,
        ("honest".to_owned(), focus.uri(), None),
    )
    .await;

    let state = state.lock();
    assert!(state.backends.contains_key("honest"));
    assert!(state.backend_aliases.is_empty());
}

#[tokio::test]
async fn a_remote_sfu_is_joined_once_for_its_homeservers_url_and_service_members() {
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, ResponseTemplate};

    for (service_first, service_user, joined) in [
        (true, "@service:remote.example", 1),
        (false, "@service:remote.example", 1),
        (true, "@service:stranger.example", 2),
        (false, "@service:stranger.example", 2),
    ] {
        let (homeserver, _sfu, room, mut own, _oldest, state) = focus_fixture(true).await;
        own.mode = CallMode::Compatibility;
        let url = "wss://sfu.remote.example";
        let hashed =
            super::membership::hashed_identity(&own.user_id, own.member_id.as_deref().unwrap());
        Mock::given(method("POST"))
            .and(path(GET_TOKEN))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(serde_json::json!({"jwt": token(&hashed, "shared")})),
            )
            .mount(homeserver.server())
            .await;
        let service = wiremock::MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/sfu/get"))
            .respond_with(ResponseTemplate::new(200).set_body_json(
                serde_json::json!({"url": url, "jwt": token(&own.identity, "shared")}),
            ))
            .mount(&service)
            .await;

        let remote = ruma::server_name!("remote.example").to_owned();
        let by_url = CallMember {
            user_id: owned_user_id!("@url:remote.example"),
            focus_servers: [(url.to_owned(), remote.clone())].into(),
            ..member(CallMode::Compatibility, 1, &[url])
        };
        let by_service = CallMember {
            user_id: service_user.try_into().unwrap(),
            ..member(CallMode::Compatibility, 2, &[&service.uri()])
        };
        let room_id = room.room_id().to_owned();
        let url_id = super::focus_backend_id(&room_id, &own, &by_url, url);
        let service_id = backend_id(&room_id, &service.uri());
        state.lock().members = vec![by_url, by_service];
        let mut missing = vec![
            (service_id, service.uri(), None),
            (url_id.clone(), url.to_owned(), Some(remote)),
        ];
        if !service_first {
            missing.reverse();
        }
        for backend in missing {
            provision_backend(&room, &state, &own, backend).await;
        }

        let state = state.lock();
        assert_eq!(
            state.backends.len(),
            joined,
            "{service_user} {service_first}"
        );
        assert!(state.backends.contains_key(&url_id));
    }
}

#[tokio::test]
async fn a_publisher_refused_on_the_calls_focus_moves_to_its_homeservers_sfu_url() {
    use wiremock::matchers::{method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let (homeserver, refusing, room, mut own, _oldest, _state) = focus_fixture(false).await;
    own.mode = CallMode::Compatibility;
    own.foci = vec![refusing.uri()];
    let hashed =
        super::membership::hashed_identity(&own.user_id, own.member_id.as_deref().unwrap());
    let jwt = token(&hashed, "r");
    Mock::given(method("GET"))
        .and(path_regex(r"/rtc/transports$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "rtc_transports": [{"type": "livekit", "url": "wss://own.example.org"}],
        })))
        .mount(homeserver.server())
        .await;
    Mock::given(method("POST"))
        .and(path(GET_TOKEN))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({"jwt": jwt})))
        .mount(homeserver.server())
        .await;
    let session = crate::test_support::session_for(&homeserver, room.client()).await;
    let state = parking_lot::Mutex::new(State::new(
        own,
        Vec::new(),
        super::StickyMemberships::default(),
        &room.room_id().to_owned(),
        true,
        None,
    ));

    let (moved, published) = super::publish_where_allowed(&session, &room, &state, false, None)
        .await
        .unwrap();

    assert_eq!(moved.foci, ["wss://own.example.org"]);
    assert_eq!(moved.identity, hashed);
    assert!(published.provision.can_publish);
    let distributor = state.lock().distributor.clone().unwrap();
    assert_eq!(distributor.lock().await.identity(), hashed);
}

#[tokio::test]
async fn a_key_from_a_member_on_an_aliased_focus_names_the_connected_backend() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let mut element = member(CallMode::Compatibility, 1, &["wss://sfu.example.org"]);
    element.user_id = owned_user_id!("@element:example.org");
    element.member_id = Some("@element:example.org:DEVICE".to_owned());
    element.identity = "hashed".to_owned();
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &["https://focus.example.org"]),
        vec![element],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );
    let publisher = backend_id(&room_id, "https://focus.example.org");
    state.backend_aliases.insert(
        backend_id(&room_id, "wss://sfu.example.org"),
        publisher.clone(),
    );
    state.pending_keys.push(super::PendingKey {
        sender: owned_user_id!("@element:example.org"),
        device: owned_device_id!("DEVICE"),
        key: key(0, &[1; 16], None, 1),
        received: crate::now_ms(),
        reported: false,
    });

    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { identity, backend_id: Some(id), .. })
            if identity == "hashed" && id == publisher
    ));
}

#[tokio::test]
async fn a_key_without_a_sent_timestamp_is_accepted() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let key = ReceivedKey::legacy(
        &serde_json::from_value(serde_json::json!({
            "room_id": room_id,
            "member_id": "member",
            "media_key": {
                "index": 4,
                "key": base64::engine::general_purpose::STANDARD.encode([7u8; 16])
            },
            "member": { "claimed_device_id": "DEVICE" }
        }))
        .unwrap(),
    )
    .unwrap();
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        vec![member(
            CallMode::Compatibility,
            1,
            &["https://sfu.example.org"],
        )],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );
    state.pending_keys = vec![super::PendingKey {
        sender: owned_user_id!("@user:example.org"),
        device: owned_device_id!("DEVICE"),
        key,
        received: crate::now_ms(),
        reported: false,
    }];

    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { key_index: 4, .. })
    ));
}

#[test]
fn a_member_that_sends_no_key_is_reported_once_after_a_wait() {
    let room_id = owned_room_id!("!call:example.org");
    let mut peer = member(CallMode::Compatibility, 1, &["https://sfu.example.org"]);
    peer.user_id = owned_user_id!("@peer:example.org");
    peer.device_id = Some(owned_device_id!("PEER"));
    peer.identity = "@peer:example.org:PEER".to_owned();
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        vec![peer.clone()],
        super::StickyMemberships::default(),
        &room_id,
        true,
        None,
    );

    super::report_silent_members(&mut state, 1_000);
    assert!(state.silent_reported.is_empty(), "it only just arrived");

    super::report_silent_members(&mut state, 1_000 + super::SILENT_MEMBER_REPORT_MS);
    assert!(state.silent_reported.contains(&peer.identity));

    state.silent_reported.clear();
    state
        .latest_keys
        .insert((peer.identity, 0), (1, vec![0; 16]));
    super::report_silent_members(&mut state, 1_000 + 2 * super::SILENT_MEMBER_REPORT_MS);
    assert!(state.silent_reported.is_empty(), "its key arrived");
}

#[tokio::test]
async fn a_key_follows_a_member_that_moves_to_an_sfu_url() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let mut before = member(CallMode::Compatibility, 1, &["https://focus.example.org"]);
    before.user_id = owned_user_id!("@peer:example.org");
    before.identity = "@peer:example.org:DEVICE".to_owned();
    before.member_id = Some(before.identity.clone());
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        vec![before.clone()],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );
    state
        .latest_keys
        .insert((before.identity.clone(), 2), (100, vec![7; 16]));
    let moved = CallMember {
        identity: "hashed".to_owned(),
        foci: vec!["wss://sfu.example.org".to_owned()],
        ..before
    };

    super::set_members(&core, CallSessionId(1), &room_id, &mut state, vec![moved]);

    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { identity, key_index: 2, key, own: false, .. })
            if identity == "hashed"
                && key == base64::engine::general_purpose::STANDARD.encode([7; 16])
    ));
}

#[tokio::test]
async fn a_key_reaches_both_identities_of_a_focus_with_two_endpoints() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let mut peer = member(CallMode::Compatibility, 1, &["https://sfu.example.org"]);
    peer.alternate_identity = Some("hashed".to_owned());
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        vec![peer],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );
    state.pending_keys = vec![super::PendingKey {
        sender: owned_user_id!("@user:example.org"),
        device: owned_device_id!("DEVICE"),
        key: key(1, &[1; 16], None, 1),
        received: crate::now_ms(),
        reported: false,
    }];

    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    let identities: Vec<_> = std::iter::from_fn(|| events.try_recv().ok())
        .filter_map(|event| match event {
            crate::protocol::CoreEvent::CallEncryptionKey { identity, .. } => Some(identity),
            _ => None,
        })
        .collect();
    assert_eq!(identities, ["@user:example.org:DEVICE", "hashed"]);
}

#[tokio::test]
async fn a_key_sent_again_unchanged_is_not_applied_twice() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let pending = |sent_ts, fill: u8| super::PendingKey {
        sender: owned_user_id!("@user:example.org"),
        device: owned_device_id!("DEVICE"),
        key: key(3, &[fill; 16], None, sent_ts),
        received: crate::now_ms(),
        reported: false,
    };
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        vec![member(
            CallMode::Compatibility,
            1,
            &["https://sfu.example.org"],
        )],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );

    state.pending_keys = vec![pending(100, 1)];
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { .. })
    ));

    state.pending_keys = vec![pending(200, 1)];
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert_eq!(
        events.try_recv().unwrap_err(),
        tokio::sync::mpsc::error::TryRecvError::Empty,
        "the same key at the same index changes nothing"
    );

    state.pending_keys = vec![pending(300, 2)];
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert!(
        matches!(
            events.try_recv(),
            Ok(crate::protocol::CoreEvent::CallEncryptionKey { .. })
        ),
        "a different key at the same index is applied"
    );
}

#[tokio::test]
async fn a_key_older_than_one_already_emitted_for_the_same_index_is_dropped() {
    let (core, mut events) = test_session().await;
    let room_id = owned_room_id!("!call:example.org");
    let pending = |sent_ts, fill: u8| super::PendingKey {
        sender: owned_user_id!("@user:example.org"),
        device: owned_device_id!("DEVICE"),
        key: key(0, &[fill; 16], None, sent_ts),
        received: crate::now_ms(),
        reported: false,
    };
    let mut state = State::new(
        member(CallMode::Compatibility, 1, &[]),
        vec![member(
            CallMode::Compatibility,
            1,
            &["https://sfu.example.org"],
        )],
        super::StickyMemberships::default(),
        &room_id,
        false,
        None,
    );

    state.pending_keys = vec![pending(200, 2), pending(100, 1)];
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);

    let Ok(crate::protocol::CoreEvent::CallEncryptionKey { key, .. }) = events.try_recv() else {
        panic!("the newer key is emitted");
    };
    assert_eq!(
        key,
        base64::engine::general_purpose::STANDARD.encode([2u8; 16])
    );
    assert_eq!(
        events.try_recv().unwrap_err(),
        tokio::sync::mpsc::error::TryRecvError::Empty,
        "the older key for the same index is dropped"
    );

    state.pending_keys.push(pending(300, 3));
    super::emit_pending(&core, CallSessionId(1), &room_id, &mut state);
    assert!(matches!(
        events.try_recv(),
        Ok(crate::protocol::CoreEvent::CallEncryptionKey { .. })
    ));
}

#[tokio::test]
async fn a_jwt_service_from_any_source_is_preferred_to_an_sfu_url() {
    use serde_json::json;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let sfu = "wss://sfu.example.org";
    let listed = "https://listed.example.org";
    let configured = "https://configured.example.org";
    let url_only = json!({"type": "livekit", "url": sfu});
    let cases = [
        (
            "a later transport of the endpoint",
            json!([
                {"type": "m.livekit", "url": sfu},
                {"type": "livekit", "url": sfu, "livekit_service_url": listed},
            ]),
            Some(configured),
            listed,
        ),
        (
            "the settings",
            json!([url_only]),
            Some(configured),
            configured,
        ),
        ("no JWT service", json!([url_only]), None, sfu),
    ];
    for (source, transports, fallback, expected) in cases {
        let server = MatrixMockServer::new().await;
        Mock::given(method("GET"))
            .and(path_regex(r"/rtc/transports$"))
            .respond_with(
                ResponseTemplate::new(200).set_body_json(json!({"rtc_transports": transports})),
            )
            .mount(server.server())
            .await;
        let client = server.client_builder().build().await;
        let room_id = owned_room_id!("!call:example.org");
        server.sync_joined_room(&client, &room_id).await;
        let room = client.get_room(&room_id).unwrap();
        let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();

        let focus = session
            .resolve_focus(&[], fallback.map(str::to_owned), &room)
            .await;

        assert_eq!(focus.as_deref(), Some(expected), "{source}");
    }
}

#[tokio::test]
async fn a_malformed_rtc_transport_does_not_hide_the_valid_ones() {
    use serde_json::json;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/rtc/transports$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "rtc_transports": [
                {"type": "m.livekit"},
                {"type": "m.livekit", "url": "wss://sfu.example.org"},
            ],
        })))
        .mount(server.server())
        .await;
    let client = server.client_builder().build().await;

    assert_eq!(
        crate::calls::stable_transports(&client).await,
        ["wss://sfu.example.org"]
    );
}

#[tokio::test]
async fn a_server_without_the_transports_endpoint_falls_back_to_the_well_known() {
    use serde_json::json;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, ResponseTemplate};

    let server = MatrixMockServer::new().await;
    let service = "https://well-known.example.org";
    Mock::given(method("GET"))
        .and(path("/.well-known/matrix/client"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "m.homeserver": {"base_url": server.server().uri()},
            "org.matrix.msc4143.rtc_foci": [{"type": "livekit", "livekit_service_url": service}],
        })))
        .mount(server.server())
        .await;
    let client = server.client_builder().build().await;
    let room_id = owned_room_id!("!call:example.org");
    server.sync_joined_room(&client, &room_id).await;
    let room = client.get_room(&room_id).unwrap();
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();

    assert_eq!(
        session.resolve_focus(&[], None, &room).await.as_deref(),
        Some(service)
    );
    assert_eq!(
        session.call_compatibility().await.unwrap().rtc_transports,
        crate::protocol::RtcTransportSource::WellKnown
    );
}
