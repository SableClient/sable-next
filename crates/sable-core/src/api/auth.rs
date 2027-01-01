use std::sync::Arc;
use std::sync::atomic::Ordering;

use sable_macros::rpc;

use crate::Core;
use crate::SignedIn;
use crate::protocol::{LoginFlowsView, RegistrationFlowsView, RegistrationResultView, RpcError};

pub use crate::auth::{
    AuthIntent, CompleteOidcLoginParams, CompleteSsoLoginParams, LoginFlowsParams, LoginIdentifier,
    StartOidcLoginParams, StartSsoLoginParams,
};
pub use crate::password_reset::{
    RequestPasswordResetEmailOk, RequestPasswordResetEmailParams, ResetPasswordParams,
};
pub use crate::qr_login::{
    QrCheckCodeParams, QrGrantContinueParams, StartQrGrantParams, StartQrLoginParams,
};
pub use crate::registration::{
    RegistrationFlowsParams, RequestRegistrationEmailParams, SubmitRegistrationEmailParams,
};

domain! {
    login,
    login_flows,
    registration_flows,
    register,
    request_registration_email,
    submit_registration_email,
    continue_registration,
    cancel_registration,
    request_password_reset_email,
    reset_password,
    start_oidc_login,
    complete_oidc_login,
    start_sso_login,
    complete_sso_login,
    start_qr_login,
    start_qr_grant,
    qr_check_code,
    qr_grant_continue,
    cancel_qr,
}

#[rpc]
async fn login(
    core: &Arc<Core>,
    #[serde(default)] reauth_account_id: Option<String>,
    homeserver: String,
    identifier: LoginIdentifier,
    password: String,
    #[serde(default)] device_display_name: Option<String>,
) -> Result<String, RpcError> {
    core.login(
        homeserver,
        identifier,
        password,
        reauth_account_id,
        device_display_name,
    )
    .await
    .map(|user_id| user_id.to_string())
}

#[rpc]
async fn login_flows(
    core: &Arc<Core>,
    params: LoginFlowsParams,
) -> Result<LoginFlowsView, RpcError> {
    core.login_flows(params).await
}

#[rpc]
async fn registration_flows(
    core: &Arc<Core>,
    params: RegistrationFlowsParams,
) -> Result<RegistrationFlowsView, RpcError> {
    core.discover_registration_flows(params).await
}

#[rpc]
async fn register(
    core: &Arc<Core>,
    homeserver: String,
    username: String,
    password: String,
    #[serde(default)] registration_email: Option<String>,
    registration_token: Option<String>,
    #[serde(default)] device_display_name: Option<String>,
) -> Result<RegistrationResultView, RpcError> {
    core.register(
        homeserver,
        username,
        password,
        registration_email,
        registration_token,
        device_display_name,
    )
    .await
}

#[rpc]
async fn request_registration_email(
    core: &Arc<Core>,
    params: RequestRegistrationEmailParams,
) -> Result<RegistrationResultView, RpcError> {
    core.request_registration_email(params).await
}

#[rpc]
async fn submit_registration_email(
    core: &Arc<Core>,
    params: SubmitRegistrationEmailParams,
) -> Result<RegistrationResultView, RpcError> {
    core.submit_registration_email(params).await
}

#[rpc]
async fn continue_registration(core: &Arc<Core>) -> Result<RegistrationResultView, RpcError> {
    core.continue_registration(true).await
}

#[rpc]
async fn cancel_registration(core: &Arc<Core>) -> Result<(), RpcError> {
    core.next_registration_attempt
        .fetch_add(1, Ordering::AcqRel);
    core.sign_in.pending_registration.lock().take();
    core.sign_in.pending_login.lock().await.take();
    Ok(())
}

#[rpc]
async fn request_password_reset_email(
    core: &Arc<Core>,
    params: RequestPasswordResetEmailParams,
) -> Result<RequestPasswordResetEmailOk, RpcError> {
    core.request_password_reset_email(params).await
}

#[rpc]
async fn reset_password(core: &Arc<Core>, params: ResetPasswordParams) -> Result<(), RpcError> {
    core.reset_password(params).await
}

#[rpc]
async fn start_oidc_login(
    core: &Arc<Core>,
    params: StartOidcLoginParams,
) -> Result<String, RpcError> {
    core.start_oidc_login(params).await
}

#[rpc]
async fn complete_oidc_login(
    core: &Arc<Core>,
    params: CompleteOidcLoginParams,
) -> Result<String, RpcError> {
    core.complete_oidc_login(params)
        .await
        .map(|user_id| user_id.to_string())
}

#[rpc]
async fn start_sso_login(
    core: &Arc<Core>,
    params: StartSsoLoginParams,
) -> Result<String, RpcError> {
    core.start_sso_login(params).await
}

#[rpc]
async fn complete_sso_login(
    core: &Arc<Core>,
    params: CompleteSsoLoginParams,
) -> Result<String, RpcError> {
    core.complete_sso_login(params)
        .await
        .map(|user_id| user_id.to_string())
}

#[rpc]
async fn start_qr_login(core: &Arc<Core>, params: StartQrLoginParams) -> Result<(), RpcError> {
    core.start_qr_login(params).await
}

#[rpc]
fn start_qr_grant(session: &SignedIn, params: StartQrGrantParams) -> Result<(), RpcError> {
    session.start_qr_grant(params)
}

#[rpc]
async fn qr_check_code(core: &Arc<Core>, params: QrCheckCodeParams) -> Result<(), RpcError> {
    core.qr_check_code(params).await
}

#[rpc]
async fn qr_grant_continue(
    core: &Arc<Core>,
    params: QrGrantContinueParams,
) -> Result<(), RpcError> {
    core.qr_grant_continue(params).await
}

#[rpc]
fn cancel_qr(core: &Arc<Core>) -> Result<(), RpcError> {
    core.cancel_qr();
    Ok(())
}
