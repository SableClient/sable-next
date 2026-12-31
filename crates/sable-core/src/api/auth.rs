use std::sync::Arc;
use std::sync::atomic::Ordering;


use super::{Handler, SessionHandler};
use crate::SignedIn;
use crate::Core;
use crate::protocol::{RpcError, LoginFlowsView, RegistrationFlowsView, RegistrationResultView};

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

#[sable_macros::wire(params)]
pub struct LoginParams {
    #[serde(default)]
    pub reauth_account_id: Option<String>,
    pub homeserver: String,
    pub identifier: LoginIdentifier,
    pub password: String,
    #[serde(default)]
    pub device_display_name: Option<String>,
}

impl Handler for LoginParams {
    type Ok = String;

    async fn run(self, core: &Arc<Core>) -> Result<String, RpcError> {
        core.login(
            self.homeserver,
            self.identifier,
            self.password,
            self.reauth_account_id,
            self.device_display_name,
        )
        .await
        .map(|user_id| user_id.to_string())
    }
}

impl Handler for LoginFlowsParams {
    type Ok = LoginFlowsView;

    async fn run(self, core: &Arc<Core>) -> Result<LoginFlowsView, RpcError> {
        core.login_flows(self).await
    }
}

impl Handler for RegistrationFlowsParams {
    type Ok = RegistrationFlowsView;

    async fn run(self, core: &Arc<Core>) -> Result<RegistrationFlowsView, RpcError> {
        core.discover_registration_flows(self).await
    }
}

#[sable_macros::wire(params)]
pub struct RegisterParams {
    pub homeserver: String,
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub registration_email: Option<String>,
    pub registration_token: Option<String>,
    #[serde(default)]
    pub device_display_name: Option<String>,
}

impl Handler for RegisterParams {
    type Ok = RegistrationResultView;

    async fn run(self, core: &Arc<Core>) -> Result<RegistrationResultView, RpcError> {
        core.register(
            self.homeserver,
            self.username,
            self.password,
            self.registration_email,
            self.registration_token,
            self.device_display_name,
        )
        .await
    }
}

impl Handler for RequestRegistrationEmailParams {
    type Ok = RegistrationResultView;

    async fn run(self, core: &Arc<Core>) -> Result<RegistrationResultView, RpcError> {
        core.request_registration_email(self).await
    }
}

impl Handler for SubmitRegistrationEmailParams {
    type Ok = RegistrationResultView;

    async fn run(self, core: &Arc<Core>) -> Result<RegistrationResultView, RpcError> {
        core.submit_registration_email(self).await
    }
}

#[sable_macros::wire(params)]
pub struct ContinueRegistrationParams {}

impl Handler for ContinueRegistrationParams {
    type Ok = RegistrationResultView;

    async fn run(self, core: &Arc<Core>) -> Result<RegistrationResultView, RpcError> {
        core.continue_registration(true).await
    }
}

#[sable_macros::wire(params)]
pub struct CancelRegistrationParams {}

impl Handler for CancelRegistrationParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.next_registration_attempt
            .fetch_add(1, Ordering::AcqRel);
        core.sign_in.pending_registration.lock().take();
        core.sign_in.pending_login.lock().await.take();
        Ok(())
    }
}

impl Handler for RequestPasswordResetEmailParams {
    type Ok = RequestPasswordResetEmailOk;

    async fn run(self, core: &Arc<Core>) -> Result<RequestPasswordResetEmailOk, RpcError> {
        core.request_password_reset_email(self)
        .await
    }
}

impl Handler for ResetPasswordParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.reset_password(self)
        .await
    }
}

impl Handler for StartOidcLoginParams {
    /// The authorization URL to open.
    type Ok = String;

    async fn run(self, core: &Arc<Core>) -> Result<String, RpcError> {
        core.start_oidc_login(self)
        .await
    }
}

impl Handler for CompleteOidcLoginParams {
    type Ok = String;

    async fn run(self, core: &Arc<Core>) -> Result<String, RpcError> {
        core.complete_oidc_login(self).await
            .map(|user_id| user_id.to_string())
    }
}

impl Handler for StartSsoLoginParams {
    /// The authorization URL to open.
    type Ok = String;

    async fn run(self, core: &Arc<Core>) -> Result<String, RpcError> {
        core.start_sso_login(self)
        .await
    }
}

impl Handler for CompleteSsoLoginParams {
    type Ok = String;

    async fn run(self, core: &Arc<Core>) -> Result<String, RpcError> {
        core.complete_sso_login(self).await
            .map(|user_id| user_id.to_string())
    }
}

impl Handler for StartQrLoginParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.start_qr_login(self)
            .await
    }
}

impl SessionHandler for StartQrGrantParams {
    type Ok = ();

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<(), RpcError>> {
        std::future::ready(session.start_qr_grant(self))
    }
}

impl Handler for QrCheckCodeParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.qr_check_code(self).await
    }
}

impl Handler for QrGrantContinueParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.qr_grant_continue(self).await
    }
}

#[sable_macros::wire(params)]
pub struct CancelQrParams {}

impl Handler for CancelQrParams {
    type Ok = ();

    fn run(self, core: &Arc<Core>) -> impl Future<Output = Result<(), RpcError>> {
        core.cancel_qr();
        std::future::ready(Ok(()))
    }
}
