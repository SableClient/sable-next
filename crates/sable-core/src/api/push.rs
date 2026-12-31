use sable_macros::rpc;

use crate::errors::CoreResultExt as _;
use std::sync::Arc;

use crate::protocol::{DiagnosticPushView, RegisteredPusherView, RpcError};
use crate::{Core, SignedIn, notifications, push_check, webpush};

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

#[rpc]
async fn set_pusher(session: &SignedIn, pusher: PusherView) -> Result<(), RpcError> {
    notifications::set_pusher(session.client(), pusher)
        .await
        .or_report(session.core(), "set_pusher")
}

#[rpc]
async fn set_email_pusher(session: &SignedIn, address: String) -> Result<(), RpcError> {
    notifications::set_email_pusher(session.client(), address)
        .await
        .or_report(session.core(), "set_email_pusher")
}

#[rpc]
async fn remove_pusher(
    session: &SignedIn,
    pushkey: String,
    app_id: String,
) -> Result<(), RpcError> {
    notifications::remove_pusher(session.client(), pushkey, app_id)
        .await
        .or_report(session.core(), "remove_pusher")
}

/// The homeserver's web push support: a VAPID key means server delivery.
// Returns the VAPID key that subscriptions must be made under.
#[rpc]
async fn web_pusher_support(session: &SignedIn) -> Result<Option<String>, RpcError> {
    webpush::support(session.client())
        .await
        .or_report(session.core(), "webpusher_support")
}

#[rpc]
async fn set_web_pusher(session: &SignedIn, pusher: WebPusherView) -> Result<(), RpcError> {
    webpush::set_pusher(session.client(), pusher)
        .await
        .or_report(session.core(), "set_webpusher")
}

#[rpc]
async fn web_pushers(session: &SignedIn) -> Result<Vec<RegisteredPusherView>, RpcError> {
    webpush::pushers(session.client())
        .await
        .or_report(session.core(), "webpushers")
}

#[rpc]
async fn ping_gateway(_core: &Arc<Core>, url: String) -> Result<Option<bool>, RpcError> {
    Ok(push_check::ping_gateway(&url).await)
}

#[rpc]
async fn send_diagnostic(
    session: &SignedIn,
    pushkey: String,
    app_id: String,
) -> Result<DiagnosticPushView, RpcError> {
    push_check::send_diagnostic_push(session.client(), &pushkey, &app_id)
        .await
        .or_report(session.core(), "send_diagnostic_push")
}

#[rpc]
async fn ack_web_pusher(
    session: &SignedIn,
    app_id: String,
    ack_token: String,
) -> Result<(), RpcError> {
    webpush::ack(session.client(), app_id, ack_token)
        .await
        .or_report(session.core(), "ack_webpusher")
}
