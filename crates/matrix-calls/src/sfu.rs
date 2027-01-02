use base64::Engine;
use matrix_sdk::Room;
use matrix_sdk::reqwest::Client;
use matrix_sdk::ruma::api::client::account::request_openid_token;
use matrix_sdk::ruma::{DeviceId, ServerName, UserId};
use serde::{Deserialize, Serialize};

pub(crate) fn livekit_identity(user_id: &UserId, device_id: &DeviceId) -> String {
    format!("{user_id}:{device_id}")
}

#[derive(Debug, Serialize)]
struct OpenIdCredentials<'a> {
    access_token: &'a str,
    token_type: &'a str,
    matrix_server_name: &'a str,
    expires_in: u64,
}

#[derive(Debug, Serialize)]
struct SfuGetRequest<'a> {
    room: &'a str,
    openid_token: OpenIdCredentials<'a>,
    device_id: &'a str,
}

#[derive(Debug, Deserialize)]
struct SfuGetResponse {
    url: String,
    jwt: String,
}

pub(crate) struct Provisioned {
    pub url: String,
    pub jwt: String,
    pub identity: String,
    pub can_publish: bool,
}

fn focus_unreachable(error: impl std::fmt::Display) -> ProvisionError {
    tracing::warn!(%error, "call focus request failed");
    ProvisionError::Unreachable
}

async fn openid_token(room: &Room) -> Result<request_openid_token::v3::Response, ProvisionError> {
    room.client()
        .account()
        .request_openid_token()
        .await
        .map_err(|error| match error {
            matrix_sdk::Error::AuthenticationRequired => ProvisionError::NotLoggedIn,
            _ => ProvisionError::OpenIdUnavailable,
        })
}

pub(crate) async fn provision(
    http: &Client,
    room: &Room,
    service_url: &str,
    device_id: &DeviceId,
) -> Result<Provisioned, ProvisionError> {
    if !is_confidential(service_url, &room.client().homeserver()) {
        return Err(ProvisionError::Insecure);
    }
    let token = openid_token(room).await?;

    let body = SfuGetRequest {
        room: room.room_id().as_str(),
        openid_token: OpenIdCredentials {
            access_token: &token.access_token,
            token_type: "Bearer",
            matrix_server_name: token.matrix_server_name.as_str(),
            expires_in: token.expires_in.as_secs(),
        },
        device_id: device_id.as_str(),
    };

    provision_request(http, service_url, &body).await
}

#[must_use]
pub fn is_confidential(service_url: &str, homeserver: &url::Url) -> bool {
    url::Url::parse(service_url)
        .is_ok_and(|url| url.scheme() == "https" || (is_loopback(&url) && is_loopback(homeserver)))
}

fn is_loopback(url: &url::Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(domain)) => domain == "localhost",
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

pub(crate) async fn provision_from_homeserver(
    room: &Room,
    url: &str,
    server_name: Option<&ServerName>,
    slot_id: &str,
    member_id: &str,
) -> Result<Provisioned, ProvisionError> {
    let response = room
        .client()
        .rtc_livekit_get_token(
            url.to_owned(),
            room.room_id().to_owned(),
            slot_id.to_owned(),
            member_id.to_owned(),
            server_name.map(ToOwned::to_owned),
        )
        .await
        .map_err(focus_unreachable)?;
    let (identity, can_publish) = jwt_claims(&response.jwt)?;
    Ok(Provisioned {
        url: url.to_owned(),
        jwt: response.jwt,
        identity,
        can_publish,
    })
}

async fn provision_request<T: Serialize>(
    http: &Client,
    service_url: &str,
    body: &T,
) -> Result<Provisioned, ProvisionError> {
    let payload = serde_json::to_vec(body).map_err(|_| ProvisionError::MalformedResponse)?;
    let response = http
        .post(format!("{}/sfu/get", service_url.trim_end_matches('/')))
        .header("Content-Type", "application/json")
        .body(payload)
        .send()
        .await
        .map_err(focus_unreachable)?;
    if !response.status().is_success() {
        return Err(ProvisionError::Refused(response.status().as_u16()));
    }
    let body = response
        .text()
        .await
        .map_err(|_| ProvisionError::MalformedResponse)?;
    let provisioned: SfuGetResponse =
        serde_json::from_str(&body).map_err(|_| ProvisionError::MalformedResponse)?;
    if provisioned.url.is_empty() || provisioned.jwt.is_empty() {
        return Err(ProvisionError::MalformedResponse);
    }
    let (identity, can_publish) = jwt_claims(&provisioned.jwt)?;
    Ok(Provisioned {
        url: provisioned.url,
        jwt: provisioned.jwt,
        identity,
        can_publish,
    })
}

#[derive(Deserialize)]
struct JwtPayload {
    sub: String,
    video: JwtVideo,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JwtVideo {
    room: String,
    can_publish: Option<bool>,
}

pub(crate) fn jwt_room(jwt: &str) -> Option<String> {
    jwt_payload(jwt).ok().map(|payload| payload.video.room)
}

fn jwt_payload(jwt: &str) -> Result<JwtPayload, ProvisionError> {
    let Some(payload) = jwt.split('.').nth(1) else {
        return Err(ProvisionError::MalformedResponse);
    };
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(payload))
        .map_err(|_| ProvisionError::MalformedResponse)?;
    serde_json::from_slice(&decoded).map_err(|_| ProvisionError::MalformedResponse)
}

fn jwt_claims(jwt: &str) -> Result<(String, bool), ProvisionError> {
    let payload = jwt_payload(jwt)?;
    if payload.sub.is_empty() || payload.video.room.is_empty() {
        return Err(ProvisionError::MalformedResponse);
    }
    Ok((payload.sub, payload.video.can_publish.unwrap_or(true)))
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ProvisionError {
    #[error("not logged in")]
    NotLoggedIn,
    #[error("the homeserver would not issue an OpenID token")]
    OpenIdUnavailable,
    #[error("the focus does not use HTTPS")]
    Insecure,
    #[error("the focus could not be reached")]
    Unreachable,
    #[error("the focus refused the token with status {0}")]
    Refused(u16),
    #[error("the focus returned an unusable token")]
    MalformedResponse,
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::{device_id, user_id};

    use super::{ProvisionError, is_confidential, jwt_claims, livekit_identity};

    #[test]
    fn an_openid_token_is_only_sent_over_https_or_within_a_local_deployment() {
        let remote = url::Url::parse("https://matrix.example.org").unwrap();
        let local = url::Url::parse("http://localhost:8008").unwrap();
        for (url, with_remote, with_local) in [
            ("https://focus.example.org", true, true),
            ("http://focus.example.org", false, false),
            ("http://localhost.example.org", false, false),
            ("http://localhost:8080", false, true),
            ("http://127.0.0.1:8080", false, true),
            ("http://[::1]:8080", false, true),
            ("not a url", false, false),
        ] {
            assert_eq!(is_confidential(url, &remote), with_remote, "{url}");
            assert_eq!(is_confidential(url, &local), with_local, "{url}");
        }
    }

    #[test]
    fn test_the_livekit_identity_pairs_with_the_legacy_endpoint() {
        assert_eq!(
            livekit_identity(user_id!("@kris:localhost"), device_id!("DEVICEID")),
            "@kris:localhost:DEVICEID"
        );
    }

    #[test]
    fn test_a_refusal_reports_the_status_and_not_the_body() {
        let message = ProvisionError::Refused(403).to_string();

        assert!(message.contains("403"));
        assert!(!message.contains("jwt"));
    }

    #[test]
    fn token_requires_a_subject_and_room() {
        assert_eq!(
            jwt_claims("x.eyJzdWIiOiJpZCIsInZpZGVvIjp7InJvb20iOiJyIn19.x"),
            Ok(("id".to_owned(), true))
        );
        assert_eq!(
            jwt_claims("x.eyJzdWIiOiIiLCJ2aWRlbyI6eyJyb29tIjoiciJ9fQ.x"),
            Err(ProvisionError::MalformedResponse)
        );
    }

    #[test]
    fn a_restricted_token_cannot_publish() {
        assert_eq!(
            jwt_claims(
                "x.eyJzdWIiOiJpZCIsInZpZGVvIjp7InJvb20iOiJyIiwiY2FuUHVibGlzaCI6ZmFsc2V9fQ.x"
            ),
            Ok(("id".to_owned(), false))
        );
    }
}
