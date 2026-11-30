#[cfg(not(target_family = "wasm"))]
use std::time::Duration;

use base64::Engine;
use matrix_sdk::Room;
use matrix_sdk::ruma::api::client::account::request_openid_token;
use matrix_sdk::ruma::{DeviceId, ServerName, UserId};
use serde::{Deserialize, Serialize};

#[cfg(not(target_family = "wasm"))]
const PROVISION_TIMEOUT: Duration = Duration::from_secs(15);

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

#[derive(Debug, Serialize)]
struct SfuGetTokenRequest<'a> {
    room_id: &'a str,
    slot_id: &'static str,
    openid_token: OpenIdCredentials<'a>,
    member: SfuMember<'a>,
}

#[derive(Debug, Serialize)]
struct SfuMember<'a> {
    id: &'a str,
    claimed_user_id: &'a str,
    claimed_device_id: &'a str,
}

#[derive(Debug, Deserialize)]
struct SfuGetResponse {
    url: String,
    jwt: String,
}

pub(crate) struct Provisioned {
    pub(crate) url: String,
    pub(crate) jwt: String,
    pub(crate) identity: String,
    pub(crate) can_publish: bool,
}

fn http_client() -> Option<reqwest::Client> {
    let builder = crate::tls::apply(reqwest::Client::builder());
    #[cfg(not(target_family = "wasm"))]
    let builder = builder.timeout(PROVISION_TIMEOUT);
    builder.build().ok()
}

fn focus_unreachable(error: impl std::fmt::Display) -> ProvisionError {
    tracing::warn!(%error, "call focus request failed");
    ProvisionError::Unreachable
}

pub(crate) async fn provision(
    room: &Room,
    service_url: &str,
    device_id: &DeviceId,
) -> Result<Provisioned, ProvisionError> {
    let client = room.client();
    let user_id = client
        .user_id()
        .ok_or(ProvisionError::NotLoggedIn)?
        .to_owned();

    let token = client
        .send(request_openid_token::v3::Request::new(user_id))
        .await
        .map_err(|_| ProvisionError::OpenIdUnavailable)?;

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

    let http = http_client().ok_or(ProvisionError::Unreachable)?;

    let payload = serde_json::to_vec(&body).map_err(|_| ProvisionError::MalformedResponse)?;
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

pub(crate) async fn provision_matrix2(
    room: &Room,
    service_url: &str,
    device_id: &DeviceId,
    member_id: &str,
) -> Result<Provisioned, ProvisionError> {
    let client = room.client();
    let user_id = client
        .user_id()
        .ok_or(ProvisionError::NotLoggedIn)?
        .to_owned();
    let token = client
        .send(request_openid_token::v3::Request::new(user_id.clone()))
        .await
        .map_err(|_| ProvisionError::OpenIdUnavailable)?;
    let body = SfuGetTokenRequest {
        room_id: room.room_id().as_str(),
        slot_id: "m.call#ROOM",
        openid_token: OpenIdCredentials {
            access_token: &token.access_token,
            token_type: "Bearer",
            matrix_server_name: token.matrix_server_name.as_str(),
            expires_in: token.expires_in.as_secs(),
        },
        member: SfuMember {
            id: member_id,
            claimed_user_id: user_id.as_str(),
            claimed_device_id: device_id.as_str(),
        },
    };
    provision_request(service_url, "get_token", &body).await
}

pub(crate) async fn provision_stable(
    room: &Room,
    url: &str,
    server_name: Option<&ServerName>,
    slot_id: &str,
    member_id: &str,
) -> Result<Provisioned, ProvisionError> {
    use matrix_sdk::ruma::api::client::rtc::livekit::get_token;
    let mut request = get_token::v1::Request::new(
        url.to_owned(),
        room.room_id().to_owned(),
        slot_id.to_owned(),
        member_id.to_owned(),
    );
    request.server_name = server_name.map(ToOwned::to_owned);
    let response = room
        .client()
        .send(request)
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

pub(crate) async fn provision_remote(
    room: &Room,
    service_url: &str,
    device_id: &DeviceId,
    member_id: &str,
    matrix2: bool,
) -> Result<Provisioned, ProvisionError> {
    if matrix2 {
        match provision_matrix2(room, service_url, device_id, member_id).await {
            Ok(provisioned) => Ok(provisioned),
            Err(error) => {
                tracing::warn!(%error, "get_token failed, falling back to sfu/get");
                provision(room, service_url, device_id).await
            }
        }
    } else {
        match provision(room, service_url, device_id).await {
            Ok(provisioned) => Ok(provisioned),
            Err(error) => {
                tracing::warn!(%error, "sfu/get failed, falling back to get_token");
                provision_matrix2(room, service_url, device_id, member_id).await
            }
        }
    }
}

async fn provision_request<T: Serialize>(
    service_url: &str,
    endpoint: &str,
    body: &T,
) -> Result<Provisioned, ProvisionError> {
    let http = http_client().ok_or(ProvisionError::Unreachable)?;
    let payload = serde_json::to_vec(body).map_err(|_| ProvisionError::MalformedResponse)?;
    let response = http
        .post(format!(
            "{}/{}",
            service_url.trim_end_matches('/'),
            endpoint
        ))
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ProvisionError {
    NotLoggedIn,
    OpenIdUnavailable,
    Unreachable,
    Refused(u16),
    MalformedResponse,
}

impl std::fmt::Display for ProvisionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotLoggedIn => f.write_str("not logged in"),
            Self::OpenIdUnavailable => {
                f.write_str("the homeserver would not issue an OpenID token")
            }
            Self::Unreachable => f.write_str("the focus could not be reached"),
            Self::Refused(status) => write!(f, "the focus refused the token with status {status}"),
            Self::MalformedResponse => f.write_str("the focus returned an unusable token"),
        }
    }
}

impl std::error::Error for ProvisionError {}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::{device_id, user_id};
    use wiremock::matchers::{body_partial_json, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::{
        OpenIdCredentials, ProvisionError, SfuGetTokenRequest, SfuMember, jwt_claims,
        livekit_identity, provision_request,
    };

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

    #[test]
    fn matrix2_request_uses_the_sticky_call_slot_and_claims() {
        let body = SfuGetTokenRequest {
            room_id: "!room:example.org",
            slot_id: "m.call#ROOM",
            openid_token: OpenIdCredentials {
                access_token: "token",
                token_type: "Bearer",
                matrix_server_name: "example.org",
                expires_in: 60,
            },
            member: SfuMember {
                id: "member",
                claimed_user_id: "@user:example.org",
                claimed_device_id: "DEVICE",
            },
        };
        let value = serde_json::to_value(body).unwrap();
        assert_eq!(value["room_id"], "!room:example.org");
        assert_eq!(value["slot_id"], "m.call#ROOM");
        assert_eq!(value["member"]["claimed_device_id"], "DEVICE");
    }

    #[tokio::test]
    async fn matrix2_request_posts_to_the_root_get_token_endpoint() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/get_token"))
            .and(body_partial_json(serde_json::json!({
                "slot_id": "m.call#ROOM",
                "member": { "id": "member" },
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "url": "wss://sfu.example.org",
                "jwt": "x.eyJzdWIiOiJpZCIsInZpZGVvIjp7InJvb20iOiJyIn19.x",
            })))
            .mount(&server)
            .await;
        let body = SfuGetTokenRequest {
            room_id: "!room:example.org",
            slot_id: "m.call#ROOM",
            openid_token: OpenIdCredentials {
                access_token: "token",
                token_type: "Bearer",
                matrix_server_name: "example.org",
                expires_in: 60,
            },
            member: SfuMember {
                id: "member",
                claimed_user_id: "@user:example.org",
                claimed_device_id: "DEVICE",
            },
        };
        let provisioned = provision_request(&server.uri(), "get_token", &body)
            .await
            .unwrap();
        assert_eq!(provisioned.identity, "id");
    }
}
