//! The proxy set on this device, sealed beside the store.
//!
//! A webview cannot hand credentials to a proxy, so it goes through a relay on the loopback
//! interface that adds them. The relay only tunnels `CONNECT` requests.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::sealed_account_data::AccountDataKey;
use crate::store::StoreError;

const SEAL_LABEL: &str = "sable.network_proxy";
const FILE: &str = "network-proxy.sealed";
const KEY: &str = "network-proxy.key";
const MAX_REQUEST_HEAD: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typegen", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum ProxyKind {
    Http,
    Socks5,
}

/// No `Debug`: it holds the password.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typegen", derive(specta::Type))]
pub struct ProxySettings {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
}

impl ProxySettings {
    fn authority(&self) -> String {
        if self.host.contains(':') {
            format!("[{}]:{}", self.host, self.port)
        } else {
            format!("{}:{}", self.host, self.port)
        }
    }

    /// `socks5h` resolves names on the proxy, so no lookup leaves the device directly.
    pub(crate) fn url(&self) -> Result<url::Url, StoreError> {
        let scheme = match self.kind {
            ProxyKind::Http => "http",
            ProxyKind::Socks5 => "socks5h",
        };
        let mut url = url::Url::parse(&format!("{scheme}://{}", self.authority()))
            .map_err(|_| StoreError::Invalid("the proxy address is not valid"))?;
        if self.has_credentials() {
            url.set_username(&self.username)
                .and_then(|()| url.set_password(Some(&self.password)))
                .map_err(|()| StoreError::Invalid("the proxy address is not valid"))?;
        }
        Ok(url)
    }

    const fn has_credentials(&self) -> bool {
        !self.username.is_empty() || !self.password.is_empty()
    }
}

fn paths(data_dir: &Path) -> (PathBuf, PathBuf) {
    (data_dir.join(FILE), data_dir.join(KEY))
}

/// A file that cannot be opened is an error, never a missing proxy: that would connect directly.
pub(crate) fn load(data_dir: &Path) -> Result<Option<ProxySettings>, StoreError> {
    let (file, key_reference) = paths(data_dir);
    let bytes = match std::fs::read(&file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let key = crate::secrets::load(&key_reference)?.ok_or(StoreError::KeyMissing)?;
    let envelope: serde_json::Value = serde_json::from_slice(&bytes)?;
    let settings = AccountDataKey::from_bytes(*key)
        .open(SEAL_LABEL, &envelope)
        .ok_or(StoreError::Invalid("the saved proxy does not open"))?;
    Ok(Some(serde_json::from_value(settings)?))
}

pub(crate) fn save(data_dir: &Path, settings: Option<&ProxySettings>) -> Result<(), StoreError> {
    use std::io::Write;

    let (file, key_reference) = paths(data_dir);
    let Some(settings) = settings else {
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        crate::secrets::forget(&key_reference);
        return Ok(());
    };
    let key = crate::secrets::load_or_create(&key_reference)?;
    let sealed = AccountDataKey::from_bytes(*key)
        .seal(SEAL_LABEL, &serde_json::to_value(settings)?)
        .map_err(StoreError::backend)?;
    std::fs::create_dir_all(data_dir)?;
    let mut temporary = tempfile::NamedTempFile::new_in(data_dir)?;
    temporary.write_all(&serde_json::to_vec(&sealed)?)?;
    temporary.as_file().sync_all()?;
    temporary.persist(&file).map_err(StoreError::backend)?;
    Ok(())
}

enum Route {
    Direct,
    Proxied(ProxySettings),
    /// A saved proxy this process could not read: nothing connects.
    Blocked,
}

type WebviewHook = Box<dyn Fn(Option<String>) + Send + Sync>;

/// Nothing may listen on a privileged port of a phone, so connecting here always fails.
const UNREACHABLE: &str = "http://127.0.0.1:1";

static ROUTE: parking_lot::RwLock<Option<Route>> = parking_lot::RwLock::new(None);
static RELAY: OnceLock<Option<SocketAddr>> = OnceLock::new();
static WEBVIEW_HOOK: OnceLock<WebviewHook> = OnceLock::new();
static CHANGED_WHILE_SIGNED_IN: AtomicBool = AtomicBool::new(false);
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// Applies the proxy saved under `data_dir` to every connection of this process, before the
/// first one. Returns the proxy a webview must use, if any. Only the first call reads the file.
pub fn install(data_dir: &Path) -> Option<String> {
    let _lock = LOCK.lock();
    if ROUTE.read().is_none() {
        apply(match load(data_dir) {
            Ok(None) => Route::Direct,
            Ok(Some(settings)) => Route::Proxied(settings),
            Err(error) => {
                tracing::error!(%error, "the saved proxy cannot be read, every connection is blocked");
                Route::Blocked
            }
        });
    }
    webview_proxy()
}

pub fn on_webview_proxy_change(hook: WebviewHook) {
    let _ = WEBVIEW_HOOK.set(hook);
}

pub(crate) fn installed() -> bool {
    ROUTE.read().is_some()
}

/// Signed-in clients keep the proxy they were built with until the app restarts.
pub(crate) fn restart_needed() -> bool {
    CHANGED_WHILE_SIGNED_IN.load(Ordering::Relaxed)
}

pub(crate) fn update(
    data_dir: &Path,
    settings: Option<ProxySettings>,
    signed_in: bool,
) -> Result<(), StoreError> {
    let _lock = LOCK.lock();
    save(data_dir, settings.as_ref())?;
    apply(settings.map_or(Route::Direct, Route::Proxied));
    if signed_in {
        CHANGED_WHILE_SIGNED_IN.store(true, Ordering::Relaxed);
    }
    if let Some(hook) = WEBVIEW_HOOK.get() {
        hook(webview_proxy());
    }
    Ok(())
}

fn apply(route: Route) {
    let core = match &route {
        Route::Direct => None,
        Route::Proxied(settings) => settings
            .url()
            .ok()
            .map(String::from)
            .or_else(|| Some(relay_url())),
        Route::Blocked => Some(relay_url()),
    };
    crate::tls::replace_proxy(core);
    *ROUTE.write() = Some(route);
}

fn webview_proxy() -> Option<String> {
    match ROUTE.read().as_ref()? {
        Route::Direct => None,
        Route::Proxied(_) | Route::Blocked => Some(relay_url()),
    }
}

fn relay_url() -> String {
    let address = RELAY.get_or_init(|| {
        start_relay()
            .inspect_err(|error| tracing::error!(%error, "could not start the proxy relay"))
            .ok()
    });
    address.map_or_else(
        || String::from(UNREACHABLE),
        |address| format!("http://{address}"),
    )
}

fn start_relay() -> std::io::Result<SocketAddr> {
    let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))?;
    listener.set_nonblocking(true)?;
    let address = listener.local_addr()?;
    std::thread::Builder::new()
        .name("sable-proxy-relay".into())
        .spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build();
            let Ok(runtime) = runtime else {
                tracing::error!("the proxy relay has no runtime");
                return;
            };
            runtime.block_on(async move {
                let Ok(listener) = TcpListener::from_std(listener) else {
                    tracing::error!("the proxy relay cannot listen");
                    return;
                };
                serve(listener).await;
            });
        })?;
    Ok(address)
}

async fn serve(listener: TcpListener) {
    loop {
        let Ok((client, _)) = listener.accept().await else {
            continue;
        };
        let upstream = match ROUTE.read().as_ref() {
            Some(Route::Proxied(settings)) => Some(settings.clone()),
            _ => None,
        };
        tokio::spawn(async move {
            if let Err(error) = relay(client, upstream.as_ref()).await {
                tracing::debug!(%error, "proxy relay connection ended");
            }
        });
    }
}

async fn relay(mut client: TcpStream, upstream: Option<&ProxySettings>) -> std::io::Result<()> {
    let Some((target, early)) = read_connect(&mut client).await? else {
        return answer(&mut client, "405 Method Not Allowed").await;
    };
    let Some(upstream) = upstream else {
        return answer(&mut client, "502 Bad Gateway").await;
    };
    let mut server = match connect_through(upstream, &target).await {
        Ok(server) => server,
        Err(error) => {
            tracing::debug!(%error, "the proxy refused a tunnel");
            return answer(&mut client, "502 Bad Gateway").await;
        }
    };
    client
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .await?;
    server.write_all(&early).await?;
    tokio::io::copy_bidirectional(&mut client, &mut server).await?;
    Ok(())
}

async fn answer(client: &mut TcpStream, status: &str) -> std::io::Result<()> {
    client
        .write_all(
            format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .as_bytes(),
        )
        .await
}

async fn read_connect(client: &mut TcpStream) -> std::io::Result<Option<(String, Vec<u8>)>> {
    let mut head = Vec::with_capacity(1024);
    let end = loop {
        if let Some(end) = head.windows(4).position(|window| window == b"\r\n\r\n") {
            break end + 4;
        }
        if head.len() >= MAX_REQUEST_HEAD {
            return Ok(None);
        }
        let mut chunk = [0u8; 1024];
        let read = client.read(&mut chunk).await?;
        if read == 0 {
            return Ok(None);
        }
        head.extend_from_slice(chunk.get(..read).unwrap_or_default());
    };
    let line = head
        .split(|byte| *byte == b'\n')
        .next()
        .and_then(|line| std::str::from_utf8(line).ok())
        .unwrap_or_default();
    let mut words = line.split_ascii_whitespace();
    let (Some("CONNECT"), Some(target)) = (words.next(), words.next()) else {
        return Ok(None);
    };
    Ok(Some((target.to_owned(), head.split_off(end))))
}

async fn connect_through(
    upstream: &ProxySettings,
    target: &str,
) -> Result<TcpStream, Box<dyn std::error::Error + Send + Sync>> {
    use hyper_util::client::legacy::connect::HttpConnector;
    use hyper_util::client::legacy::connect::proxy::{SocksV5, Tunnel};
    use tower_service::Service;

    let destination: http::Uri = format!("http://{target}").parse()?;
    let proxy: http::Uri = format!("http://{}", upstream.authority()).parse()?;
    let mut connector = HttpConnector::new();
    connector.enforce_http(false);
    let stream = match upstream.kind {
        ProxyKind::Socks5 => {
            let mut socks = SocksV5::new(proxy, connector);
            if upstream.has_credentials() {
                socks = socks.with_auth(upstream.username.clone(), upstream.password.clone());
            }
            socks.call(destination).await?
        }
        ProxyKind::Http => {
            use base64::Engine;

            let mut tunnel = Tunnel::new(proxy, connector);
            if upstream.has_credentials() {
                let credentials = base64::engine::general_purpose::STANDARD
                    .encode(format!("{}:{}", upstream.username, upstream.password));
                tunnel = tunnel.with_auth(format!("Basic {credentials}").parse()?);
            }
            tunnel.call(destination).await?
        }
    };
    Ok(stream.into_inner())
}

#[cfg(test)]
#[path = "network_proxy_tests.rs"]
mod tests;
