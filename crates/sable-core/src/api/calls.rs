use std::sync::Arc;

use matrix_sdk::ruma::OwnedRoomId;
use serde::{Deserialize, Serialize};

use super::{Handler, SessionHandler, Json};
use crate::SignedIn;
use crate::Core;
use crate::protocol::{CallBackendView, CallCompatibilityView, CallIntent, CallMode, CallModeReason, CallSessionId, CallSupportView, RpcError, TurnServerView};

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

#[derive(Debug, Clone, Copy, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RtcLivekitEndpoint {
    GetToken,
    DelegateDelayedLeave,
}

#[sable_macros::wire(params)]
pub struct TurnServerParams {}

impl SessionHandler for TurnServerParams {
    type Ok = TurnServerView;

    async fn run(self, session: &SignedIn) -> Result<TurnServerView, RpcError> {
        session.turn_server().await
    }
}

#[sable_macros::wire(params)]
pub struct RtcTransportsParams {}

impl SessionHandler for RtcTransportsParams {
    type Ok = Json;

    async fn run(self, session: &SignedIn) -> Result<Json, RpcError> {
        session.rtc_transports().await.map(Json)
    }
}

#[sable_macros::wire(params)]
pub struct RtcLivekitParams {
    pub endpoint: RtcLivekitEndpoint,
    pub body: serde_json::Value,
}

impl SessionHandler for RtcLivekitParams {
    type Ok = Json;

    async fn run(self, session: &SignedIn) -> Result<Json, RpcError> {
        session.rtc_livekit(self.endpoint, &self.body).await.map(Json)
    }
}

#[sable_macros::wire(params)]
pub struct JoinParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub livekit_service_url: Option<String>,
    #[serde(default)]
    pub mode: Option<CallMode>,
    #[serde(default)]
    pub intent: Option<CallIntent>,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct JoinOk {
    pub session: CallSessionId,
    pub url: String,
    pub jwt: String,
    pub identity: String,
    pub encrypt_media: bool,
    pub mode: CallMode,
    pub mode_reason: CallModeReason,
    pub sticky_available: bool,
    pub peer_modes: Vec<CallMode>,
    pub can_publish: bool,
    pub publisher_id: String,
    pub backends: Vec<CallBackendView>,
}

impl SessionHandler for JoinParams {
    type Ok = JoinOk;

    async fn run(self, session: &SignedIn) -> Result<JoinOk, RpcError> {
        session.join_call(
            self.room_id,
            self.livekit_service_url,
            self.mode,
            self.intent,
        )
        .await
    }
}

#[sable_macros::wire(params)]
pub struct CompatibilityParams {}

impl SessionHandler for CompatibilityParams {
    type Ok = CallCompatibilityView;

    async fn run(self, session: &SignedIn) -> Result<CallCompatibilityView, RpcError> {
        session.call_compatibility().await
    }
}

#[sable_macros::wire(params)]
pub struct SupportParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub livekit_service_url: Option<String>,
}

impl SessionHandler for SupportParams {
    type Ok = CallSupportView;

    async fn run(self, session: &SignedIn) -> Result<CallSupportView, RpcError> {
        session.call_support(self)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct LeaveParams {
    pub session: CallSessionId,
}

impl Handler for LeaveParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.signed_in()?.leave_call(self.session).await
    }
}

#[sable_macros::wire(params)]
pub struct SetScreenSharingParams {
    pub session: CallSessionId,
    pub active: bool,
}

impl SessionHandler for SetScreenSharingParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_call_screen_sharing(self)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct SetDeafenedParams {
    pub session: CallSessionId,
    pub deafened: bool,
}

impl SessionHandler for SetDeafenedParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_call_deafened(self).await
    }
}

#[sable_macros::wire(params)]
pub struct SetIntentParams {
    pub session: CallSessionId,
    pub intent: CallIntent,
}

impl SessionHandler for SetIntentParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_call_intent(self).await
    }
}

#[sable_macros::wire(params)]
pub struct SendReactionParams {
    pub session: CallSessionId,
    pub emoji: String,
    pub name: String,
    #[serde(default)]
    pub sound: Option<String>,
}

impl SessionHandler for SendReactionParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.send_call_reaction(self).await
    }
}

#[sable_macros::wire(params)]
pub struct ReactionSoundParams {
    pub source: String,
}

impl SessionHandler for ReactionSoundParams {
    /// The sound file, base64 encoded.
    type Ok = String;

    async fn run(self, session: &SignedIn) -> Result<String, RpcError> {
        session.call_reaction_sound(self.source).await
    }
}

#[sable_macros::wire(params)]
pub struct OwnKeyInUseParams {
    pub session: CallSessionId,
    pub key_index: u8,
}

impl SessionHandler for OwnKeyInUseParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.confirm_own_call_key(self).await
    }
}

#[sable_macros::wire(params)]
pub struct DeclineParams {
    pub room_id: OwnedRoomId,
    pub notification_event_id: String,
}

impl SessionHandler for DeclineParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.decline_call(self)
            .await
    }
}
