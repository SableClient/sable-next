use crate::errors::CoreResultExt as _;
use std::sync::Arc;


use super::{Handler, SessionHandler};
use crate::protocol::{DiagnosticPushView, RegisteredPusherView, RpcError};
use crate::{Core, notifications, push_check, webpush, SignedIn};

pub use crate::notifications::PusherView;
pub use crate::webpush::WebPusherView;

domain! {
    set_pusher,
    set_email_pusher,
    remove_pusher,
    web_pusher_support,
    set_web_pusher,
    web_pushers,
    ping_gateway,
    send_diagnostic,
    ack_web_pusher,
}

#[sable_macros::wire(params)]
pub struct SetPusherParams {
    pub pusher: PusherView,
}

impl SessionHandler for SetPusherParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        notifications::set_pusher(session.client(), self.pusher)
            .await
            .or_report(session.core(), "set_pusher")
    }
}

#[sable_macros::wire(params)]
pub struct SetEmailPusherParams {
    pub address: String,
}

impl SessionHandler for SetEmailPusherParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        notifications::set_email_pusher(session.client(), self.address)
            .await
            .or_report(session.core(), "set_email_pusher")
    }
}

#[sable_macros::wire(params)]
pub struct RemovePusherParams {
    pub pushkey: String,
    pub app_id: String,
}

impl SessionHandler for RemovePusherParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        notifications::remove_pusher(session.client(), self.pushkey, self.app_id)
            .await
            .or_report(session.core(), "remove_pusher")
    }
}

/// The homeserver's web push support: a VAPID key means server delivery.
#[sable_macros::wire(params)]
pub struct WebPusherSupportParams {}

impl SessionHandler for WebPusherSupportParams {
    /// `Some` carries the VAPID key subscriptions must be minted under.
    type Ok = Option<String>;

    async fn run(self, session: &SignedIn) -> Result<Option<String>, RpcError> {
        webpush::support(session.client())
            .await
            .or_report(session.core(), "webpusher_support")
    }
}

#[sable_macros::wire(params)]
pub struct SetWebPusherParams {
    pub pusher: WebPusherView,
}

impl SessionHandler for SetWebPusherParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        webpush::set_pusher(session.client(), self.pusher)
            .await
            .or_report(session.core(), "set_webpusher")
    }
}

#[sable_macros::wire(params)]
pub struct WebPushersParams {}

impl SessionHandler for WebPushersParams {
    type Ok = Vec<RegisteredPusherView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<RegisteredPusherView>, RpcError> {
        webpush::pushers(session.client())
            .await
            .or_report(session.core(), "webpushers")
    }
}

#[sable_macros::wire(params)]
pub struct PingGatewayParams {
    pub url: String,
}

impl Handler for PingGatewayParams {
    type Ok = Option<bool>;

    async fn run(self, _core: &Arc<Core>) -> Result<Option<bool>, RpcError> {
        Ok(push_check::ping_gateway(&self.url).await)
    }
}

#[sable_macros::wire(params)]
pub struct SendDiagnosticParams {
    pub pushkey: String,
    pub app_id: String,
}

impl SessionHandler for SendDiagnosticParams {
    type Ok = DiagnosticPushView;

    async fn run(self, session: &SignedIn) -> Result<DiagnosticPushView, RpcError> {
        push_check::send_diagnostic_push(session.client(), &self.pushkey, &self.app_id)
            .await
            .or_report(session.core(), "send_diagnostic_push")
    }
}

#[sable_macros::wire(params)]
pub struct AckWebPusherParams {
    pub app_id: String,
    pub ack_token: String,
}

impl SessionHandler for AckWebPusherParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        webpush::ack(session.client(), self.app_id, self.ack_token)
            .await
            .or_report(session.core(), "ack_webpusher")
    }
}
