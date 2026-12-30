use std::collections::BTreeSet;
use std::time::Duration;

use matrix_sdk::{Client, HttpResult};
use ruma::api::FeatureFlag;
use ruma::api::client::delayed_events::update_delayed_event::UpdateAction;
use ruma::api::client::delayed_events::{schedule_delayed_event, update_delayed_event};
use ruma::events::TimelineEventType;
use ruma::events::sticky::StickyDurationMs;
use ruma::serde::Raw;
use ruma::{OwnedRoomId, TransactionId};
use serde_json::value::RawValue as RawJsonValue;

const MSC4140: &str = "org.matrix.msc4140";
const MSC4140_STABLE: &str = "org.matrix.msc4140.stable";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct DelayedEventsSupport {
    stable: bool,
    unstable: bool,
}

impl DelayedEventsSupport {
    pub(crate) fn from_features(features: &BTreeSet<FeatureFlag>) -> Self {
        let has = |name: &str| features.iter().any(|feature| feature.as_str() == name);
        Self {
            stable: has(MSC4140_STABLE),
            unstable: has(MSC4140),
        }
    }

    pub(crate) const fn any(self) -> bool {
        self.stable || self.unstable
    }

    /// Listing has no stable endpoint yet (MSC4486), only the unstable one.
    pub(crate) const fn can_list(self) -> bool {
        self.unstable
    }
}

pub(crate) async fn support(client: &Client) -> HttpResult<DelayedEventsSupport> {
    Ok(DelayedEventsSupport::from_features(
        &client.unstable_features().await?,
    ))
}

pub(crate) struct DelayedEvent {
    pub(crate) room_id: OwnedRoomId,
    pub(crate) event_type: String,
    pub(crate) state_key: Option<String>,
    pub(crate) content: Box<RawJsonValue>,
    pub(crate) delay: Duration,
    pub(crate) sticky_duration_ms: Option<u32>,
}

pub(crate) async fn send(client: &Client, event: DelayedEvent) -> HttpResult<String> {
    let mut request = schedule_delayed_event::v3::Request::new_raw(
        TimelineEventType::from(event.event_type),
        event.room_id,
        TransactionId::new(),
        event.delay,
        event.state_key,
        Raw::from_json(event.content),
    );
    request.sticky_duration_ms = event.sticky_duration_ms.map(StickyDurationMs::new_clamped);
    Ok(client.send(request).await?.delay_id)
}

pub(crate) async fn update(
    client: &Client,
    delay_id: String,
    action: UpdateAction,
) -> HttpResult<()> {
    client
        .send(update_delayed_event::v1::Request::new(delay_id, action))
        .await?;
    Ok(())
}

#[cfg(test)]
#[cfg(not(target_family = "wasm"))]
mod tests {
    use std::time::Duration;

    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use ruma::api::client::delayed_events::update_delayed_event::UpdateAction;
    use ruma::owned_room_id;
    use serde_json::json;
    use wiremock::matchers::{body_json, method, path};
    use wiremock::{Mock, ResponseTemplate};

    use super::{DelayedEvent, send, update};

    async fn client_with(features: serde_json::Value) -> (MatrixMockServer, matrix_sdk::Client) {
        let server = MatrixMockServer::new().await;
        Mock::given(method("GET"))
            .and(path("/_matrix/client/versions"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({"versions": ["v1.13"], "unstable_features": features})),
            )
            .mount(server.server())
            .await;
        let client = server.client_builder().no_server_versions().build().await;
        (server, client)
    }
    fn event(state_key: Option<&str>) -> DelayedEvent {
        DelayedEvent {
            room_id: owned_room_id!("!room:example.org"),
            event_type: "m.room.message".to_owned(),
            state_key: state_key.map(ToOwned::to_owned),
            content: serde_json::value::to_raw_value(
                &json!({"msgtype": "m.text", "body": "later"}),
            )
            .unwrap(),
            delay: Duration::from_millis(5000),
            sticky_duration_ms: None,
        }
    }

    #[tokio::test]
    async fn a_stable_server_gets_the_stable_endpoints() {
        let (server, client) =
            client_with(json!({"org.matrix.msc4140": true, "org.matrix.msc4140.stable": true}))
                .await;
        Mock::given(method("PUT"))
            .and(wiremock::matchers::path_regex(
                r"^/_matrix/client/v3/rooms/!room:example.org/delayed_event/m.room.message/[^/]+$",
            ))
            .and(body_json(
                json!({"delay_ms": 5000, "content": {"msgtype": "m.text", "body": "later"}}),
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"delay_id": "d1"})))
            .expect(1)
            .mount(server.server())
            .await;
        Mock::given(method("POST"))
            .and(path("/_matrix/client/v1/delayed_events/d1/cancel"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .expect(1)
            .mount(server.server())
            .await;

        let delay_id = send(&client, event(None)).await.unwrap();
        assert_eq!(delay_id, "d1");
        update(&client, delay_id, UpdateAction::Cancel)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn a_stable_server_carries_the_sticky_duration_in_the_body() {
        let (server, client) = client_with(json!({"org.matrix.msc4140.stable": true})).await;
        Mock::given(method("PUT"))
            .and(wiremock::matchers::path_regex(
                r"^/_matrix/client/v3/rooms/!room:example.org/delayed_event/m.room.message/[^/]+$",
            ))
            .and(body_json(json!({
                "delay_ms": 5000,
                "org.matrix.msc4354.sticky_duration_ms": 3_600_000,
                "content": {"msgtype": "m.text", "body": "later"}
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"delay_id": "d3"})))
            .expect(1)
            .mount(server.server())
            .await;

        let sticky = DelayedEvent {
            sticky_duration_ms: Some(3_600_000),
            ..event(None)
        };
        let delay_id = send(&client, sticky).await.unwrap();
        assert_eq!(delay_id, "d3");
    }

    #[tokio::test]
    async fn an_unstable_server_gets_the_same_requests_on_its_unstable_paths() {
        let (server, client) = client_with(json!({"org.matrix.msc4140": true})).await;
        Mock::given(method("PUT"))
            .and(wiremock::matchers::path_regex(
                r"^/_matrix/client/unstable/org.matrix.msc4140/rooms/!room:example.org/delayed_event/m.room.message/[^/]+$",
            ))
            .and(body_json(json!({
                "delay_ms": 5000,
                "state_key": "key",
                "content": {"msgtype": "m.text", "body": "later"}
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"delay_id": "d2"})))
            .expect(1)
            .mount(server.server())
            .await;
        Mock::given(method("POST"))
            .and(path(
                "/_matrix/client/unstable/org.matrix.msc4140/delayed_events/d2/restart",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .expect(1)
            .mount(server.server())
            .await;

        let delay_id = send(&client, event(Some("key"))).await.unwrap();
        assert_eq!(delay_id, "d2");
        update(&client, delay_id, UpdateAction::Restart)
            .await
            .unwrap();
    }
}
