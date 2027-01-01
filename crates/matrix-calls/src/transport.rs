//! Which SFUs a homeserver offers for calls.

use std::collections::BTreeSet;

use matrix_sdk::ruma::api::FeatureFlag;
use matrix_sdk::ruma::api::client::rtc::RtcTransport;
use matrix_sdk::{Client, Room};
use serde_json::Value;

use crate::membership::{self, CallMember};
use crate::sticky;

#[must_use]
pub fn matrix2_supported(features: &BTreeSet<FeatureFlag>) -> bool {
    sticky::supported(features)
        && features
            .iter()
            .any(|feature| feature.as_str() == "org.matrix.msc4143.stable")
}

mod transport_discovery {
    use ruma::api::{auth_scheme::AccessToken, request, response};
    use ruma::metadata;
    use ruma::serde::Raw;

    metadata! {
        method: GET,
        rate_limited: false,
        authentication: AccessToken,
        history: {
            unstable => "/_matrix/client/unstable/org.matrix.msc4143/rtc/transports",
            stable("org.matrix.msc4143.stable") => "/_matrix/client/v1/rtc/transports",
        }
    }

    #[request]
    pub(super) struct Request {}

    #[response]
    pub(super) struct Response {
        #[serde(default)]
        pub transports: Vec<Raw<ruma::api::client::rtc::RtcTransport>>,
        #[serde(default)]
        pub rtc_transports: Vec<Raw<ruma::api::client::rtc::RtcTransport>>,
    }
}

pub async fn endpoint_transports(client: &Client) -> Vec<RtcTransport> {
    let Ok(response) = client.send(transport_discovery::Request {}).await else {
        return Vec::new();
    };
    response
        .transports
        .iter()
        .chain(&response.rtc_transports)
        .filter_map(|raw| {
            raw.deserialize()
                .inspect_err(|error| tracing::warn!("skipping an invalid RTC transport: {error}"))
                .ok()
        })
        .collect()
}

pub async fn stable_transports(client: &Client) -> Vec<String> {
    endpoint_transports(client)
        .await
        .into_iter()
        .filter_map(|transport| {
            (transport.transport_type() == "m.livekit")
                .then(|| {
                    transport
                        .data()
                        .get("url")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .flatten()
        })
        .filter(|url| membership::is_sfu_url(url))
        .collect()
}

pub(crate) fn pick_focus(
    advertised: &[String],
    discovered: &[String],
    configured: Option<String>,
) -> Option<String> {
    advertised
        .iter()
        .chain(discovered)
        .find(|url| !url.trim().is_empty())
        .cloned()
        .or_else(|| configured.filter(|url| !url.trim().is_empty()))
}

#[expect(
    deprecated,
    reason = "calls still get their token from the JWT service of the earlier MSC4195"
)]
#[must_use]
pub fn livekit_foci(transports: Vec<RtcTransport>) -> Vec<String> {
    transports
        .into_iter()
        .filter_map(|transport| {
            let (service_url, url) = match transport {
                RtcTransport::LiveKit(livekit) => (livekit.service_url, Some(livekit.url)),
                RtcTransport::LegacyLiveKit(livekit) => (livekit.service_url, livekit.url),
                _ => return None,
            };
            service_url
                .filter(|url| !url.trim().is_empty())
                .or_else(|| url.filter(|url| membership::is_sfu_url(url)))
        })
        .collect()
}

pub(crate) async fn discovered_foci(client: &Client) -> Vec<String> {
    let foci = livekit_foci(endpoint_transports(client).await);
    if !foci.is_empty() {
        return foci;
    }
    livekit_foci(client.well_known_rtc_transports().await.unwrap_or_default())
}

/// The focus to publish on: the one a running call uses, or else the server's or `configured`.
pub async fn resolve_focus(
    members: &[CallMember],
    configured: Option<String>,
    room: &Room,
) -> Option<String> {
    let advertised = membership::advertised_service_urls(members);
    if let Some(url) = pick_focus(&advertised, &[], None) {
        return Some(url);
    }
    let (sfu_urls, services): (Vec<_>, Vec<_>) = discovered_foci(&room.client())
        .await
        .into_iter()
        .partition(|focus| membership::is_sfu_url(focus));
    // Older clients can only follow a JWT service, so an SFU URL is the last resort.
    pick_focus(&[], &services, configured).or_else(|| sfu_urls.into_iter().next())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_a_transport_offers_its_jwt_service_before_its_sfu_url() {
        let transports = serde_json::from_value(serde_json::json!([
            {"type": "livekit", "livekit_service_url": "https://legacy.example"},
            {"type": "m.livekit", "url": "wss://sfu.example", "livekit_service_url": "https://current.example"},
            {"type": "m.livekit", "url": "wss://sfu-only.example"},
            {"type": "livekit", "url": "wss://deployed-sfu-only.example"},
            {"type": "livekit", "url": "https://not-a-websocket.example"},
        ]))
        .unwrap();

        assert_eq!(
            livekit_foci(transports),
            [
                "https://legacy.example",
                "https://current.example",
                "wss://sfu-only.example",
                "wss://deployed-sfu-only.example",
            ]
        );
    }

    #[test]
    fn stable_transport_discovery_reads_the_stable_response() {
        let transport: RtcTransport = serde_json::from_value(
            serde_json::json!({"type":"m.livekit", "url":"wss://focus.example"}),
        )
        .unwrap();
        assert_eq!(transport.transport_type(), "m.livekit");
        assert_eq!(transport.data()["url"], "wss://focus.example");
    }

    #[test]
    fn test_a_running_call_outranks_the_server_which_outranks_the_deployment() {
        let advertised = vec!["https://running.example".to_owned()];
        let discovered = vec!["https://server.example".to_owned()];
        let configured = Some("https://deployment.example".to_owned());

        assert_eq!(
            pick_focus(&advertised, &discovered, configured.clone()),
            Some("https://running.example".to_owned())
        );
        assert_eq!(
            pick_focus(&[], &discovered, configured.clone()),
            Some("https://server.example".to_owned())
        );
        assert_eq!(
            pick_focus(&[], &[], configured),
            Some("https://deployment.example".to_owned())
        );
        assert_eq!(pick_focus(&[], &[], None), None);
    }
}
