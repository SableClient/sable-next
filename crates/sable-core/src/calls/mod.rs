#[cfg(test)]
mod notify_sdk_tests;
#[cfg(test)]
mod tests;

use std::sync::Arc;
#[cfg(not(target_family = "wasm"))]
use std::time::Duration;

use matrix_calls::incoming::{IncomingCall, InviteEvent, InviteWatcher};
use matrix_calls::room_slot::SlotBlocked;
use matrix_calls::sfu::ProvisionError;
use matrix_calls::{
    Backend, Call, CallEvent, CallHandle, CallHost, JoinError, JoinOptions, Joined, ModeReason,
    OwnUpdate, Participant, SignalingStage, announce, membership, sticky, transport,
};
use matrix_sdk::BoxFuture;
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::{EventId, OwnedRoomId};
use serde::Serialize;

use crate::delayed_events::DelayedEventsSupport;
use crate::protocol::{
    CallBackendView, CallCompatibilityView, CallIntent, CallMemberView, CallMode, CallModeReason,
    CallSessionId, CallSignalingStage, CallSupportView, CoreEvent, RpcCode, RpcError,
    RtcTransportSource,
};
use crate::{Core, ResultExt, SignedIn};

pub(crate) use matrix_calls::incoming::validate_invite;
pub use matrix_calls::notify::system_call_uuid;

#[cfg(not(target_family = "wasm"))]
const PROVISION_TIMEOUT: Duration = Duration::from_secs(15);

#[sable_macros::wire(params)]
pub struct DeclineParams {
    pub room_id: OwnedRoomId,
    pub notification_event_id: String,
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

#[sable_macros::wire(params)]
pub struct OwnKeyInUseParams {
    pub session: CallSessionId,
    pub key_index: u8,
}

#[sable_macros::wire(params)]
pub struct SendReactionParams {
    pub session: CallSessionId,
    pub emoji: String,
    pub name: String,
    #[serde(default)]
    pub sound: Option<String>,
}

#[sable_macros::wire(params)]
pub struct SetDeafenedParams {
    pub session: CallSessionId,
    pub deafened: bool,
}

#[sable_macros::wire(params)]
pub struct SetIntentParams {
    pub session: CallSessionId,
    pub intent: CallIntent,
}

#[sable_macros::wire(params)]
pub struct SetScreenSharingParams {
    pub session: CallSessionId,
    pub active: bool,
}

#[sable_macros::wire(params)]
pub struct SupportParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub livekit_service_url: Option<String>,
}

impl From<Participant> for CallMemberView {
    fn from(member: Participant) -> Self {
        Self {
            user_id: member.user_id,
            device_id: member.device_id,
            identity: member.identity,
            alternate_identity: member.alternate_identity,
            backend_id: member.backend_id,
            joined_ts: member.joined_ts,
            screen_sharing: member.screen_sharing,
            deafened: member.deafened,
            unverified_device: member.unverified_device,
        }
    }
}

impl From<Backend> for CallBackendView {
    fn from(backend: Backend) -> Self {
        Self {
            id: backend.id,
            url: backend.url,
            jwt: backend.jwt,
            identity: backend.identity,
        }
    }
}

impl From<ModeReason> for CallModeReason {
    fn from(reason: ModeReason) -> Self {
        match reason {
            ModeReason::Requested => Self::Requested,
            ModeReason::StickyOnly => Self::StickyOnly,
            ModeReason::StickyPeer => Self::StickyPeer,
            ModeReason::LegacyPeer => Self::LegacyPeer,
            ModeReason::Fresh => Self::Fresh,
        }
    }
}

fn views<T, V: From<T>>(items: Vec<T>) -> Vec<V> {
    items.into_iter().map(V::from).collect()
}

fn core_event(session: CallSessionId, event: CallEvent) -> CoreEvent {
    match event {
        CallEvent::Members(members) => CoreEvent::CallMembers {
            session,
            members: views(members),
        },
        CallEvent::Backends {
            revision,
            publisher_id,
            backends,
        } => CoreEvent::CallBackends {
            session,
            revision,
            publisher_id,
            backends: views(backends),
        },
        CallEvent::EncryptionKey {
            identity,
            backend_id,
            key_index,
            key,
            own,
        } => CoreEvent::CallEncryptionKey {
            session,
            identity,
            key_index,
            key,
            own,
            backend_id,
        },
        CallEvent::Reaction {
            identity,
            emoji,
            name,
            sound,
        } => CoreEvent::CallReaction {
            session,
            identity,
            emoji,
            name,
            sound,
        },
        CallEvent::SignalingError { stage, fatal } => CoreEvent::CallSignalingError {
            session,
            stage: match stage {
                SignalingStage::Membership => CallSignalingStage::Membership,
                SignalingStage::Sync => CallSignalingStage::Sync,
                SignalingStage::Provision => CallSignalingStage::Provision,
            },
            fatal,
        },
        CallEvent::Ended => CoreEvent::CallEnded { session },
    }
}

struct Host {
    signed_in: SignedIn,
    session: CallSessionId,
}

impl CallHost for Host {
    fn is_current(&self) -> bool {
        self.signed_in.is_current()
    }

    fn emit(&self, event: CallEvent) {
        self.signed_in
            .emit_if_current(core_event(self.session, event));
    }

    fn leave_then_emit(&self, event: CallEvent) {
        let signed_in = self.signed_in.clone();
        let session = self.session;
        self.signed_in.track_session_task(async move {
            if let Err(error) = signed_in.leave_call(session).await {
                tracing::warn!("could not leave the call: {error:?}");
            }
            signed_in.emit_if_current(core_event(session, event));
        });
    }

    fn spawn(&self, work: BoxFuture<'static, ()>) {
        self.signed_in.track_session_task(work);
    }

    fn http_client(&self) -> Option<reqwest::Client> {
        let builder = crate::tls::apply(reqwest::Client::builder());
        #[cfg(not(target_family = "wasm"))]
        let builder = builder.timeout(PROVISION_TIMEOUT);
        builder.build().ok()
    }
}

impl Core {
    fn join_error(&self, error: JoinError) -> RpcError {
        match error {
            JoinError::NotLoggedIn => RpcCode::NotLoggedIn.into(),
            JoinError::Matrix2Unsupported => RpcCode::Unsupported.into(),
            JoinError::NoFocus => RpcCode::NoCallFocus.into(),
            JoinError::Slot(SlotBlocked::NotAllowed | SlotBlocked::Missing) => {
                tracing::info!("no open call slot and no permission to open one");
                RpcCode::Denied.into()
            }
            JoinError::Slot(SlotBlocked::Unsupported) => {
                tracing::info!("the open call slot uses an unknown encryption");
                RpcCode::Unsupported.into()
            }
            JoinError::Slot(SlotBlocked::Unknown) => {
                tracing::warn!("the call slot could not be read");
                RpcCode::Unavailable.into()
            }
            JoinError::Slot(SlotBlocked::Send(error)) | JoinError::Membership(error) => {
                self.rpc_error("join_call", &error)
            }
            JoinError::Provision { service, source } => self.provision_error(&service, &source),
            error @ (JoinError::IdentityMismatch | JoinError::NotConfirmed) => {
                self.failed("join_call", error)
            }
        }
    }

    fn provision_error(&self, service_url: &str, error: &ProvisionError) -> RpcError {
        match error {
            ProvisionError::NotLoggedIn => RpcCode::NotLoggedIn.into(),
            ProvisionError::Unreachable | ProvisionError::OpenIdUnavailable => {
                tracing::warn!(service_url, "{error}");
                RpcCode::Unavailable.into()
            }
            ProvisionError::Refused(status) if *status == 429 || *status >= 500 => {
                tracing::warn!(service_url, "{error}");
                RpcCode::Unavailable.into()
            }
            ProvisionError::Refused(_)
            | ProvisionError::Insecure
            | ProvisionError::MalformedResponse => self.failed_report(
                "join_call_provision",
                crate::errors::CoreError::new(error).wrap(service_url),
            ),
        }
    }

    pub async fn end_all_calls(self: &Arc<Self>) {
        if let Ok(session) = self.signed_in() {
            session.end_calls().await;
        }
    }
}

impl SignedIn {
    pub(crate) async fn end_calls(&self) {
        let calls: Vec<Call> = self
            .state()
            .calls
            .lock()
            .await
            .drain()
            .map(|(_, call)| call)
            .collect();

        for call in calls {
            let room_id = call.handle().room().room_id().to_owned();
            if let Err(error) = call.hang_up().await.or_failed(self.core(), "leave_call") {
                tracing::warn!(?error, %room_id, "could not hang up on session end");
            }
        }
    }

    pub(crate) async fn call_compatibility(&self) -> Result<CallCompatibilityView, RpcError> {
        let client = self.client();
        let features = client
            .unstable_features()
            .await
            .or_failed(self.core(), "call_compatibility")?;
        let rtc_transports = if !transport::endpoint_transports(client).await.is_empty() {
            RtcTransportSource::Endpoint
        } else if client
            .well_known_rtc_transports()
            .await
            .is_ok_and(|transports| !transport::livekit_foci(transports).is_empty())
        {
            RtcTransportSource::WellKnown
        } else {
            RtcTransportSource::None
        };
        Ok(CallCompatibilityView {
            sticky_events: sticky::supported(&features),
            delayed_events: DelayedEventsSupport::from_features(&features).any(),
            rtc_transports,
        })
    }

    pub(crate) async fn call_support(
        &self,
        SupportParams {
            room_id,
            livekit_service_url,
        }: SupportParams,
    ) -> Result<CallSupportView, RpcError> {
        let room = self.room(&room_id)?;
        let members = membership::active_members(&room).await;
        let mut has_focus = transport::resolve_focus(&members, livekit_service_url, &room)
            .await
            .is_some();
        let features = room.client().unstable_features().await.unwrap_or_default();
        let matrix2 = transport::matrix2_supported(&features);
        if !has_focus && matrix2 {
            has_focus = !transport::stable_transports(&room.client())
                .await
                .is_empty();
        }
        if !has_focus && matrix2 {
            let encrypted = self.core().room_is_encrypted(&room).await?;
            let connection = self.core().allocate_subscription().0;
            has_focus = matrix_calls::sticky_call_has_focus(&room, encrypted, connection).await;
        }
        let levels = room.power_levels_or_default().await;
        let can_join = levels.user_can_send_state(room.own_user_id(), StateEventType::CallMember)
            || (matrix2 && membership::can_send_member(&room, &levels));

        Ok(CallSupportView {
            has_focus,
            can_join,
        })
    }

    pub(crate) fn prefetch_call_well_known(&self) {
        let client = self.client().clone();
        self.track_session_task(async move {
            let _ = client.well_known_rtc_transports().await;
        });
    }

    #[cfg_attr(
        target_family = "wasm",
        expect(
            clippy::arc_with_non_send_sync,
            reason = "the WASM core is single-threaded"
        )
    )]
    pub(crate) async fn join_call(
        &self,
        room_id: OwnedRoomId,
        livekit_service_url: Option<String>,
        mode: Option<CallMode>,
        intent: Option<CallIntent>,
    ) -> Result<JoinOk, RpcError> {
        let room = self.room(&room_id)?;
        let encrypted = self.core().room_is_encrypted(&room).await?;
        let session = CallSessionId(self.core().allocate_subscription().0);
        let host = Arc::new(Host {
            signed_in: self.clone(),
            session,
        });
        let options = JoinOptions {
            focus: livekit_service_url,
            mode,
            intent,
            encrypted,
            connection: session.0,
        };
        let pending = matrix_calls::join(host, room, options)
            .await
            .map_err(|error| self.core().join_error(error))?;
        let mut calls = self.state().calls.lock().await;
        // The teardown hangs up only the calls it drained before this one.
        if !self.is_current() || self.has_ended() {
            drop(calls);
            pending.abort().await;
            return Err(RpcCode::NotLoggedIn.into());
        }
        let (call, joined) = pending.start();
        calls.insert(session, call);
        drop(calls);
        self.reapply_app_activity().await;
        self.refresh_presence().await;
        if !self.is_current() {
            return Err(RpcCode::NotLoggedIn.into());
        }
        let Joined {
            url,
            jwt,
            identity,
            mode,
            mode_reason,
            sticky_available,
            peer_modes,
            can_publish,
            publisher_id,
            backends,
        } = joined;
        Ok(JoinOk {
            session,
            url,
            jwt,
            identity,
            encrypt_media: encrypted,
            mode,
            mode_reason: mode_reason.into(),
            sticky_available,
            peer_modes,
            can_publish,
            publisher_id,
            backends: views(backends),
        })
    }

    pub(crate) async fn leave_call(&self, session: CallSessionId) -> Result<(), RpcError> {
        let call = self
            .state()
            .calls
            .lock()
            .await
            .remove(&session)
            .ok_or(RpcCode::UnknownCall)?;
        let result = call.hang_up().await.or_failed(self.core(), "leave_call");
        self.refresh_presence().await;
        // A call kept sync running past `Suspended`; stop it before the audio session ends.
        self.apply_app_activity(false).await;
        result
    }

    pub(crate) async fn decline_call(
        &self,
        DeclineParams {
            room_id,
            notification_event_id,
        }: DeclineParams,
    ) -> Result<(), RpcError> {
        let invite_id =
            EventId::parse(&notification_event_id).or_failed(self.core(), "decline_call")?;
        announce::decline(&self.room(&room_id)?, &invite_id)
            .await
            .or_failed(self.core(), "decline_call")
    }

    async fn call(&self, session: CallSessionId) -> Result<CallHandle, RpcError> {
        let calls = self.state().calls.lock().await;
        let call = calls.get(&session).ok_or(RpcCode::UnknownCall)?;
        Ok(call.handle().clone())
    }

    pub(crate) async fn set_call_screen_sharing(
        &self,
        SetScreenSharingParams { session, active }: SetScreenSharingParams,
    ) -> Result<(), RpcError> {
        self.call(session)
            .await?
            .update(OwnUpdate::ScreenSharing(active))
            .await
            .or_failed(self.core(), "set_call_screen_sharing")
    }

    pub(crate) async fn set_call_deafened(
        &self,
        SetDeafenedParams { session, deafened }: SetDeafenedParams,
    ) -> Result<(), RpcError> {
        self.call(session)
            .await?
            .update(OwnUpdate::Deafened(deafened))
            .await
            .or_failed(self.core(), "set_call_deafened")
    }

    pub(crate) async fn set_call_intent(
        &self,
        SetIntentParams { session, intent }: SetIntentParams,
    ) -> Result<(), RpcError> {
        self.call(session)
            .await?
            .update(OwnUpdate::Intent(Some(intent)))
            .await
            .or_failed(self.core(), "set_call_intent")
    }

    pub(crate) async fn send_call_reaction(
        &self,
        SendReactionParams {
            session,
            emoji,
            name,
            sound,
        }: SendReactionParams,
    ) -> Result<(), RpcError> {
        self.call(session)
            .await?
            .react(emoji, name, sound)
            .await
            .or_failed(self.core(), "send_call_reaction")
    }

    pub(crate) async fn confirm_own_call_key(
        &self,
        OwnKeyInUseParams { session, key_index }: OwnKeyInUseParams,
    ) -> Result<(), RpcError> {
        self.call(session).await?.confirm_own_key(key_index).await;
        Ok(())
    }

    pub(crate) fn watch_incoming_calls(&self) {
        let mut watcher = InviteWatcher::new(self.client());
        let signed_in = self.clone();
        self.track_session_task(async move {
            let core = signed_in.core();
            let report = |event| signed_in.report_invite(event);
            loop {
                core.wait_for_stores().await;
                if core
                    .until_stores_close(watcher.run(&report))
                    .await
                    .is_some()
                {
                    break;
                }
            }
        });
    }

    fn report_invite(&self, event: InviteEvent) {
        self.emit_if_current(match event {
            InviteEvent::Ended(notification_event_id) => CoreEvent::IncomingCallEnded {
                notification_event_id,
            },
            InviteEvent::Incoming(IncomingCall {
                room,
                invite_id,
                sender,
                sender_name,
                ring,
                has_video,
                expires_at_ms,
            }) => CoreEvent::IncomingCall {
                room_id: room.room_id().to_owned(),
                system_call_uuid: system_call_uuid(
                    room.own_user_id().as_str(),
                    room.room_id().as_str(),
                    &invite_id,
                ),
                notification_event_id: invite_id,
                sender_name: self.core().nicknames().name(
                    &sender,
                    sender_name
                        .as_deref()
                        .and_then(sable_model::text::visible_name),
                ),
                sender,
                room_name: room.cached_display_name().map(|name| name.to_string()),
                ring,
                has_video,
                expires_at_ms,
            },
        });
    }
}
