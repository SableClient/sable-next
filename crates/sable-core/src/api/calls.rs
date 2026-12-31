use std::sync::Arc;

use matrix_sdk::ruma::OwnedRoomId;

use super::{Handler, SessionHandler, Json};
use crate::SignedIn;
use crate::Core;
use crate::protocol::{CallCompatibilityView, CallIntent, CallMode, CallSessionId, CallSupportView, RpcError, TurnServerView};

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

impl SessionHandler for SetScreenSharingParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_call_screen_sharing(self)
            .await
    }
}

impl SessionHandler for SetDeafenedParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_call_deafened(self).await
    }
}

impl SessionHandler for SetIntentParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_call_intent(self).await
    }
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

impl SessionHandler for OwnKeyInUseParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.confirm_own_call_key(self).await
    }
}

impl SessionHandler for DeclineParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.decline_call(self)
            .await
    }
}
