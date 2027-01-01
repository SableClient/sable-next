use std::sync::Arc;

use base64::Engine as _;
use matrix_calls::room_slot::SlotBlocked;
use matrix_calls::{CallMode, JoinError};
use matrix_sdk::ruma::{event_id, room_id};
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk_ui::sync_service::SyncService;
use serde_json::json;

use crate::protocol::{RpcCode, RtcTransportSource};
use crate::test_support::{get, joined_client, post, post_match, session_for};
use crate::{Core, session::Session, store::MemorySessionStore};

async fn focus_room() -> (MatrixMockServer, wiremock::MockServer, matrix_sdk::Room) {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!call:example.org");
    let client = joined_client(&server, &[room_id]).await;
    server
        .mock_room_send_state()
        .ok(event_id!("$member"))
        .mount()
        .await;
    post_match(&server, r"/openid/request_token$")
        .json(json!({
            "access_token": "openid", "token_type": "Bearer",
            "matrix_server_name": "example.org", "expires_in": 3600,
        }))
        .await;
    let sfu = wiremock::MockServer::start().await;
    let claims = json!({
        "sub": format!("{}:{}", client.user_id().unwrap(), client.device_id().unwrap()),
        "video": {"room": "r", "canPublish": true},
    });
    let claims = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string());
    post(&sfu, "/sfu/get")
        .json(json!({"url": "wss://oldest.example.org", "jwt": format!("x.{claims}.x")}))
        .await;
    let room = client.get_room(room_id).unwrap();
    (server, sfu, room)
}

#[tokio::test]
async fn rejoining_a_call_resumes_sync_after_a_background_leave() {
    use matrix_sdk_ui::sync_service::State as SyncState;
    use std::time::Duration;

    let (server, sfu, room) = focus_room().await;
    server
        .mock_sliding_sync()
        .with_delay(Duration::from_secs(1))
        .ok_json(json!({"pos": "p", "lists": {}, "rooms": {}}))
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

#[tokio::test]
async fn join_errors_map_to_rpc_codes() {
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
    for (error, code) in [
        (JoinError::NotLoggedIn, RpcCode::NotLoggedIn),
        (JoinError::Matrix2Unsupported, RpcCode::Unsupported),
        (JoinError::NoFocus, RpcCode::NoCallFocus),
        (JoinError::Slot(SlotBlocked::NotAllowed), RpcCode::Denied),
        (JoinError::Slot(SlotBlocked::Missing), RpcCode::Denied),
        (
            JoinError::Slot(SlotBlocked::Unsupported),
            RpcCode::Unsupported,
        ),
        (JoinError::Slot(SlotBlocked::Unknown), RpcCode::Unavailable),
    ] {
        assert_eq!(core.join_error(error).code, code);
    }
    let error = core.join_error(JoinError::IdentityMismatch);
    assert!(
        format!("{error:?}").contains("identity mismatch"),
        "{error:?}"
    );
}

#[tokio::test]
async fn a_well_known_focus_is_reported_as_such() {
    let server = MatrixMockServer::new().await;
    let service = "https://well-known.example.org";
    get(&server, "/.well-known/matrix/client")
        .json(json!({
            "m.homeserver": {"base_url": server.server().uri()},
            "org.matrix.msc4143.rtc_foci": [{"type": "livekit", "livekit_service_url": service}],
        }))
        .await;
    let client = server.client_builder().build().await;
    let session = session_for(&server, client).await;

    assert_eq!(
        session.call_compatibility().await.unwrap().rtc_transports,
        RtcTransportSource::WellKnown
    );
}
