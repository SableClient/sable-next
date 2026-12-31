use std::sync::Arc;

use matrix_sdk::ruma::OwnedRoomId;
use sable_macros::rpc;

use super::Json;
use crate::Core;
use crate::SignedIn;
use crate::protocol::{
    CallCompatibilityView, CallIntent, CallMode, CallSessionId, CallSupportView, RpcError,
    TurnServerView,
};

pub use crate::calls::{
    DeclineParams, JoinOk, OwnKeyInUseParams, SendReactionParams, SetDeafenedParams,
    SetIntentParams, SetScreenSharingParams, SupportParams,
};
pub use crate::widgets::RtcLivekitEndpoint;

domain! {
    turn_server,
    rtc_transports,
    rtc_livekit,
    join,
    compatibility,
    support,
    leave,
    set_screen_sharing,
    set_deafened,
    set_intent,
    send_reaction,
    reaction_sound,
    own_key_in_use,
    decline,
}

#[rpc]
async fn turn_server(session: &SignedIn) -> Result<TurnServerView, RpcError> {
    session.turn_server().await
}

#[rpc]
async fn rtc_transports(session: &SignedIn) -> Result<Json, RpcError> {
    session.rtc_transports().await.map(Json)
}

#[rpc]
async fn rtc_livekit(
    session: &SignedIn,
    endpoint: RtcLivekitEndpoint,
    body: serde_json::Value,
) -> Result<Json, RpcError> {
    session.rtc_livekit(endpoint, &body).await.map(Json)
}

#[rpc]
async fn join(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] livekit_service_url: Option<String>,
    #[serde(default)] mode: Option<CallMode>,
    #[serde(default)] intent: Option<CallIntent>,
) -> Result<JoinOk, RpcError> {
    session
        .join_call(room_id, livekit_service_url, mode, intent)
        .await
}

#[rpc]
async fn compatibility(session: &SignedIn) -> Result<CallCompatibilityView, RpcError> {
    session.call_compatibility().await
}

#[rpc]
async fn support(session: &SignedIn, params: SupportParams) -> Result<CallSupportView, RpcError> {
    session.call_support(params).await
}

#[rpc]
async fn leave(core: &Arc<Core>, session: CallSessionId) -> Result<(), RpcError> {
    core.signed_in()?.leave_call(session).await
}

#[rpc]
async fn set_screen_sharing(
    session: &SignedIn,
    params: SetScreenSharingParams,
) -> Result<(), RpcError> {
    session.set_call_screen_sharing(params).await
}

#[rpc]
async fn set_deafened(session: &SignedIn, params: SetDeafenedParams) -> Result<(), RpcError> {
    session.set_call_deafened(params).await
}

#[rpc]
async fn set_intent(session: &SignedIn, params: SetIntentParams) -> Result<(), RpcError> {
    session.set_call_intent(params).await
}

#[rpc]
async fn send_reaction(session: &SignedIn, params: SendReactionParams) -> Result<(), RpcError> {
    session.send_call_reaction(params).await
}

#[rpc]
async fn reaction_sound(session: &SignedIn, source: String) -> Result<String, RpcError> {
    session.call_reaction_sound(source).await
}

#[rpc]
async fn own_key_in_use(session: &SignedIn, params: OwnKeyInUseParams) -> Result<(), RpcError> {
    session.confirm_own_call_key(params).await
}

#[rpc]
async fn decline(session: &SignedIn, params: DeclineParams) -> Result<(), RpcError> {
    session.decline_call(params).await
}
