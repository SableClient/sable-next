#[cfg(not(target_family = "wasm"))]
use crate::errors::{CoreError, ReportExt};
use matrix_sdk::reqwest::ClientBuilder;

#[cfg(not(target_family = "wasm"))]
static PROXY: parking_lot::RwLock<Option<String>> = parking_lot::RwLock::new(None);

/// # Errors
///
/// When `url` is not a proxy `reqwest` can use, or a proxy was already set.
#[cfg(not(target_family = "wasm"))]
pub fn set_proxy(url: String) -> Result<(), CoreError> {
    reqwest::Proxy::all(&url).backend()?;
    let mut proxy = PROXY.write();
    if proxy.is_some() {
        return Err(CoreError::invalid("the proxy is already set"));
    }
    *proxy = Some(url);
    Ok(())
}

/// Clients built from now on use `url`, those already built keep theirs.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn replace_proxy(url: Option<String>) {
    *PROXY.write() = url;
}

#[cfg(not(target_family = "wasm"))]
fn with_proxy(builder: ClientBuilder) -> ClientBuilder {
    let proxy = PROXY.read().as_deref().map(reqwest::Proxy::all);
    match proxy {
        Some(Ok(proxy)) => builder.proxy(proxy),
        _ => builder,
    }
}

#[cfg(not(target_family = "wasm"))]
pub(crate) fn proxy_configured() -> bool {
    PROXY.read().is_some()
}

#[cfg(target_family = "wasm")]
pub(crate) const fn proxy_configured() -> bool {
    false
}

// rustls panics when both `ring` and `aws-lc-rs` are enabled and no default is installed.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn install_crypto_provider() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}

#[cfg(all(not(target_os = "android"), not(target_family = "wasm")))]
#[must_use = "returns the configured builder"]
pub fn apply(builder: ClientBuilder) -> ClientBuilder {
    with_proxy(builder.user_agent(crate::USER_AGENT))
}

#[cfg(target_family = "wasm")]
#[must_use = "returns the configured builder"]
pub const fn apply(builder: ClientBuilder) -> ClientBuilder {
    builder
}

#[cfg(target_os = "android")]
#[must_use = "returns the configured builder"]
pub fn apply(builder: ClientBuilder) -> ClientBuilder {
    let builder = with_proxy(builder.user_agent(crate::USER_AGENT));
    let Some(config) = client_config() else {
        return builder;
    };
    builder.tls_backend_preconfigured(config)
}

pub(crate) fn openid_client() -> reqwest::Result<reqwest::Client> {
    let builder = apply(reqwest::Client::builder());
    #[cfg(not(target_family = "wasm"))]
    let builder = builder
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none());
    builder.build()
}

#[cfg(not(target_family = "wasm"))]
pub(crate) fn apply_sdk(builder: matrix_sdk::ClientBuilder) -> matrix_sdk::ClientBuilder {
    use std::time::Duration;

    // Pings evict a connection left on the network the device switched away from.
    let Ok(client) = apply(
        reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .http2_keep_alive_interval(Duration::from_secs(15))
            .http2_keep_alive_timeout(Duration::from_secs(10)),
    )
    .build() else {
        return builder;
    };
    builder.http_client(client)
}

#[cfg(target_family = "wasm")]
pub(crate) const fn apply_sdk(builder: matrix_sdk::ClientBuilder) -> matrix_sdk::ClientBuilder {
    builder
}

#[cfg(target_os = "android")]
fn client_config() -> Option<rustls::ClientConfig> {
    let provider = std::sync::Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .ok()?
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Some(config)
}
