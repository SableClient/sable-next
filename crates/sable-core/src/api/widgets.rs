use std::sync::Arc;

use matrix_sdk::ruma::OwnedRoomId;
use sable_macros::rpc;

use super::Json;
use crate::Core;
use crate::SignedIn;
use crate::protocol::RpcError;

pub use crate::widgets::RestartDelayedEventParams;

domain! {
    send_delayed_event,
    send_sticky_event,
    restart_delayed_event,
    send_to_device,
    room_sticky_events,
    set_widget_feed,
}

#[rpc]
async fn send_delayed_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    #[serde(default)] state_key: Option<String>,
    content: serde_json::Value,
    delay_ms: u64,
    #[serde(default)] sticky_duration_ms: Option<u32>,
) -> Result<String, RpcError> {
    session
        .widget_send_delayed_event(
            &room_id,
            &event_type,
            state_key,
            content,
            delay_ms,
            sticky_duration_ms,
        )
        .await
}

#[rpc]
async fn send_sticky_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    content: serde_json::Value,
    sticky_duration_ms: u32,
) -> Result<String, RpcError> {
    session
        .widget_send_sticky_event(&room_id, &event_type, content, sticky_duration_ms)
        .await
        .map(|event_id| event_id.to_string())
}

#[rpc]
async fn restart_delayed_event(
    session: &SignedIn,
    params: RestartDelayedEventParams,
) -> Result<(), RpcError> {
    session.restart_delayed_event(params).await
}

#[rpc]
async fn send_to_device(
    session: &SignedIn,
    event_type: String,
    encrypted: bool,
    messages: serde_json::Value,
) -> Result<(), RpcError> {
    session
        .widget_send_to_device(&event_type, encrypted, messages)
        .await
}

#[rpc]
fn room_sticky_events(core: &Arc<Core>, room_id: OwnedRoomId) -> Result<Vec<Json>, RpcError> {
    core.signed_in()
        .and_then(|session| session.room_sticky_events(&room_id))
        .map(|events| events.into_iter().map(Json).collect())
}

#[rpc]
fn set_widget_feed(core: &Arc<Core>, enabled: bool) -> Result<(), RpcError> {
    core.set_widget_feed(enabled);
    Ok(())
}
