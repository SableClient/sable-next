use std::sync::Arc;
use std::sync::atomic::Ordering;

use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk::ruma::api::federation::discovery::get_server_version;
use sable_macros::rpc;
use serde::{Deserialize, Serialize};

use super::Handler;
#[cfg(not(target_family = "wasm"))]
use crate::ResultExt;
use crate::protocol::{
    HomeserverSoftwareView, OAuthMetadataView, OpenIdTokenView, RpcError, ServerSupportView,
    SessionInfo, SyncStatus, TermsPolicyView,
};
use crate::{Core, SignedIn};

pub use crate::accounts::{RemoveAccountParams, SwitchAccountParams};
pub use crate::settings::SearchTuning;

domain! {
    restore,
    list_accounts,
    switch_account,
    remove_account,
    logout,
    reset_local_cache,
    homeserver_info,
    oauth_metadata,
    access_token,
    open_id_token,
    sync_status,
    retry_sync,
    server_features,
    server_support,
    delayed_events_supported,
    qr_grant_supported,
    set_search_options,
    set_network_conditions,
    set_app_in_foreground,
    set_read_room,
    integration_manager_url,
    integration_manager_terms,
    accept_integration_manager_terms,
    known_rooms,
    network_proxy,
    set_network_proxy,
}

#[rpc]
async fn restore(core: &Arc<Core>) -> Result<Option<SessionInfo>, RpcError> {
    core.restore().await
}

#[rpc]
async fn list_accounts(core: &Arc<Core>) -> Result<Vec<SessionInfo>, RpcError> {
    core.list_accounts().await
}

#[rpc]
async fn switch_account(
    core: &Arc<Core>,
    params: SwitchAccountParams,
) -> Result<SessionInfo, RpcError> {
    core.switch_account(params).await
}

#[rpc]
async fn remove_account(core: &Arc<Core>, params: RemoveAccountParams) -> Result<(), RpcError> {
    core.remove_inactive_account(params).await
}

#[rpc]
async fn logout(core: &Arc<Core>) -> Result<(), RpcError> {
    core.logout().await
}

#[sable_macros::wire(params)]
pub struct ResetLocalCacheParams {}

impl Handler for ResetLocalCacheParams {
    type Ok = ();

    #[cfg(not(target_family = "wasm"))]
    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        core.reset_local_cache().await
    }

    #[cfg(target_family = "wasm")]
    fn run(self, _core: &Arc<Core>) -> impl Future<Output = Result<(), RpcError>> {
        std::future::ready(Err(crate::protocol::RpcCode::Unsupported.into()))
    }
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct HomeserverInfoOk {
    pub homeserver: String,
    pub server: Option<HomeserverSoftwareView>,
}

#[rpc]
async fn homeserver_info(session: &SignedIn) -> Result<HomeserverInfoOk, RpcError> {
    let client = session.client();
    let server = match client.send(get_server_version::v1::Request::new()).await {
        Ok(response) => response.server.map(software_view),
        Err(error) => {
            tracing::debug!(%error, "the homeserver did not report its version");
            delegated_server_software(client).await
        }
    };

    Ok(HomeserverInfoOk {
        homeserver: client.homeserver().to_string(),
        server,
    })
}

fn software_view(server: get_server_version::v1::Server) -> HomeserverSoftwareView {
    HomeserverSoftwareView {
        name: server.name,
        version: server.version,
    }
}

async fn delegated_server_software(client: &matrix_sdk::Client) -> Option<HomeserverSoftwareView> {
    #[derive(Deserialize)]
    struct WellKnown {
        #[serde(rename = "m.server")]
        server: String,
    }
    #[derive(Deserialize)]
    struct Version {
        server: Option<get_server_version::v1::Server>,
    }

    async fn get_json<T: serde::de::DeserializeOwned>(
        client: &matrix_sdk::Client,
        url: &str,
    ) -> Option<T> {
        let response = client
            .http_client()
            .raw()
            .get(url)
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        serde_json::from_slice(&response.bytes().await.ok()?).ok()
    }

    let server_name = client.user_id()?.server_name();
    let well_known = get_json::<WellKnown>(
        client,
        &format!("https://{server_name}/.well-known/matrix/server"),
    )
    .await;
    let host = federation_host(
        server_name.as_str(),
        well_known.as_ref().map(|known| known.server.as_str()),
    );
    let version = get_json::<Version>(
        client,
        &format!("https://{host}/_matrix/federation/v1/version"),
    )
    .await;
    version?.server.map(software_view)
}

fn federation_host(server_name: &str, delegated: Option<&str>) -> String {
    let host = delegated.unwrap_or(server_name);
    let has_port = host
        .rsplit(']')
        .next()
        .is_some_and(|tail| tail.contains(':'));
    if has_port {
        host.to_owned()
    } else {
        format!("{host}:8448")
    }
}

#[rpc]
fn access_token(core: &Arc<Core>) -> Result<Option<String>, RpcError> {
    core.signed_in()
        .map(|session| session.client().access_token())
}

#[rpc]
async fn open_id_token(session: &SignedIn) -> Result<OpenIdTokenView, RpcError> {
    session.openid_token().await
}

#[rpc]
fn sync_status(core: &Arc<Core>) -> Result<SyncStatus, RpcError> {
    core.signed_in()
        .map(|session| core.shown_sync_status(session.sync_service().state().get()))
}

#[rpc]
async fn retry_sync(session: &SignedIn) -> Result<(), RpcError> {
    session
        .until_ended(session.core().retry_sync(&session.sync_service()))
        .await;
    Ok(())
}

#[rpc]
async fn oauth_metadata(session: &SignedIn) -> Result<Option<OAuthMetadataView>, RpcError> {
    let client = session.client();
    Ok(session
        .core()
        .oauth_metadata(client, "oauth_metadata")
        .await?
        .as_ref()
        .map(crate::oauth_metadata::view))
}

#[rpc]
async fn server_features(session: &SignedIn) -> Result<Vec<String>, RpcError> {
    session.server_features().await
}

#[rpc]
async fn server_support(session: &SignedIn) -> Result<ServerSupportView, RpcError> {
    session.server_support().await
}

#[rpc]
async fn delayed_events_supported(session: &SignedIn) -> Result<bool, RpcError> {
    session.scheduling_supported().await
}

#[rpc]
async fn qr_grant_supported(session: &SignedIn) -> Result<bool, RpcError> {
    session.qr_grant_supported().await
}

#[sable_macros::wire(params)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct SetSearchOptionsParams {
    pub sharing: bool,
    pub disk_budget_mb: u32,
    pub crawler: bool,
    pub unmetered_only: bool,
    pub server_search: bool,
    pub tuning: SearchTuning,
}

impl Handler for SetSearchOptionsParams {
    type Ok = ();

    async fn run(self, core: &Arc<Core>) -> Result<(), RpcError> {
        let session = core.signed_in().ok();
        let was_sharing = core
            .settings
            .search_sharing
            .swap(self.sharing, Ordering::Relaxed);
        if !self.sharing {
            if was_sharing && let Some(session) = &session {
                session.forget_search_sharing().await;
            }
            if let Some(session) = &session {
                session.cancel_search_peers();
                session.state().search.peers.reset();
            }
        }
        core.search_network.set_unmetered_only(self.unmetered_only);
        let tuning = self.tuning.clamped();
        *core.settings.search_tuning.lock() = tuning;
        if let Some(session) = &session {
            session.state().search.crawl.lock().tuning = tuning;
        }
        core.settings
            .search_crawler_enabled
            .store(self.crawler, Ordering::Relaxed);
        core.settings
            .server_search_enabled
            .store(self.server_search, Ordering::Relaxed);
        if let Some(session) = &session {
            session
                .state()
                .search
                .index
                .lock()
                .await
                .set_disk_budget_mb(self.disk_budget_mb);
        }
        if let Some(session) = &session {
            session.refresh_search_sharing().await;
        }

        Ok(())
    }
}

#[rpc]
async fn set_network_conditions(
    core: &Arc<Core>,
    available: bool,
    unmetered: bool,
) -> Result<(), RpcError> {
    core.update_network_conditions(available, unmetered).await;
    Ok(())
}

#[rpc]
async fn set_app_in_foreground(core: &Arc<Core>, foreground: bool) -> Result<(), RpcError> {
    core.update_app_in_foreground(foreground).await;
    Ok(())
}

#[rpc]
fn set_read_room(
    core: &Arc<Core>,
    #[serde(default)] room_id: Option<OwnedRoomId>,
) -> Result<(), RpcError> {
    if let Ok(session) = core.signed_in() {
        session.set_read_room(room_id);
    }
    Ok(())
}

#[rpc]
async fn integration_manager_url(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<String, RpcError> {
    session.integration_manager_url(&room_id).await
}

#[rpc]
async fn integration_manager_terms(session: &SignedIn) -> Result<Vec<TermsPolicyView>, RpcError> {
    session.integration_manager_terms().await
}

#[rpc]
async fn accept_integration_manager_terms(
    session: &SignedIn,
    urls: Vec<String>,
) -> Result<(), RpcError> {
    session.accept_integration_manager_terms(urls).await
}

#[rpc]
fn known_rooms(core: &Arc<Core>) -> Result<Vec<String>, RpcError> {
    core.signed_in().map(|session| {
        session
            .known_room_ids()
            .iter()
            .map(ToString::to_string)
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use super::federation_host;

    #[test]
    fn federation_host_follows_delegation_and_defaults_to_8448() {
        assert_eq!(
            federation_host("example.org", Some("fed.example.org")),
            "fed.example.org:8448"
        );
        assert_eq!(
            federation_host("example.org", Some("fed.example.org:443")),
            "fed.example.org:443"
        );
        assert_eq!(federation_host("example.org", None), "example.org:8448");
        assert_eq!(federation_host("[::1]", None), "[::1]:8448");
        assert_eq!(federation_host("[::1]:8008", None), "[::1]:8008");
    }
}

#[derive(Debug, Serialize)]
#[sable_macros::wire]
pub struct SavedProxyView {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub has_password: bool,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire]
pub struct NetworkProxyView {
    pub saved: Option<SavedProxyView>,
    /// A saved proxy this device can no longer open, so every connection is blocked.
    pub unreadable: bool,
    /// Changed while signed in: the signed-in account keeps the old proxy until the app restarts.
    pub restart_needed: bool,
}

#[cfg(target_family = "wasm")]
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum ProxyKind {
    Http,
    Socks5,
}

#[cfg(not(target_family = "wasm"))]
use crate::network_proxy::ProxyKind;

#[rpc]
fn network_proxy(core: &Arc<Core>) -> Result<NetworkProxyView, RpcError> {
    network_proxy_view(core)
}

#[cfg(target_family = "wasm")]
fn network_proxy_view(_core: &Core) -> Result<NetworkProxyView, RpcError> {
    Err(crate::protocol::RpcCode::Unsupported.into())
}

#[cfg(not(target_family = "wasm"))]
fn network_proxy_view(core: &Core) -> Result<NetworkProxyView, RpcError> {
    if !crate::network_proxy::installed() {
        return Err(crate::protocol::RpcCode::Unsupported.into());
    }
    let saved = crate::network_proxy::load(std::path::Path::new(&core.store_id));
    Ok(NetworkProxyView {
        unreadable: saved.is_err(),
        saved: saved.ok().flatten().map(|settings| SavedProxyView {
            kind: settings.kind,
            host: settings.host,
            port: settings.port,
            username: settings.username,
            has_password: !settings.password.is_empty(),
        }),
        restart_needed: crate::network_proxy::restart_needed(),
    })
}

/// `password` left out keeps the saved one.
#[derive(Deserialize)]
#[sable_macros::wire]
pub struct ProxyInput {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: String,
    pub password: Option<String>,
}

#[derive(Deserialize)]
#[sable_macros::wire(inline)]
pub struct SetNetworkProxyParams {
    pub proxy: Option<ProxyInput>,
}

impl Handler for SetNetworkProxyParams {
    type Ok = ();

    fn run(self, core: &Arc<Core>) -> impl Future<Output = Result<(), RpcError>> {
        std::future::ready(set_network_proxy(core, self.proxy))
    }
}

#[cfg(target_family = "wasm")]
fn set_network_proxy(_core: &Arc<Core>, _proxy: Option<ProxyInput>) -> Result<(), RpcError> {
    Err(crate::protocol::RpcCode::Unsupported.into())
}

#[cfg(not(target_family = "wasm"))]
fn set_network_proxy(core: &Arc<Core>, proxy: Option<ProxyInput>) -> Result<(), RpcError> {
    use crate::network_proxy::ProxySettings;
    use crate::protocol::RpcCode;

    if !crate::network_proxy::installed() {
        return Err(RpcCode::Unsupported.into());
    }
    let data_dir = std::path::Path::new(&core.store_id);
    let settings = match proxy {
        None => None,
        Some(input) => {
            let host = input
                .host
                .trim()
                .trim_start_matches('[')
                .trim_end_matches(']');
            if host.is_empty() || input.port == 0 {
                return Err(RpcCode::InvalidUrl.into());
            }
            let password = input.password.unwrap_or_else(|| {
                crate::network_proxy::load(data_dir)
                    .ok()
                    .flatten()
                    .map(|saved| saved.password)
                    .unwrap_or_default()
            });
            let settings = ProxySettings {
                kind: input.kind,
                host: host.to_owned(),
                port: input.port,
                username: input.username,
                password,
            };
            if settings.url().is_err() {
                return Err(RpcCode::InvalidUrl.into());
            }
            Some(settings)
        }
    };
    crate::network_proxy::update(data_dir, settings, core.signed_in().is_ok())
        .or_failed(core, "save proxy")
}
