use super::RelationsFilter;
use crate::{
    Core,
    api::calls::RtcLivekitEndpoint,
    protocol::{CoreEvent, RpcCode, RpcError},
    store::MemorySessionStore,
};
use matrix_sdk::{ruma::room_id, test_utils::mocks::MatrixMockServer};
use matrix_sdk_test::JoinedRoomBuilder;
use serde_json::json;
use std::{sync::Arc, time::Duration};
use wiremock::{
    Mock, ResponseTemplate,
    matchers::{body_json, header, method, path, path_regex, query_param},
};

#[test]
fn an_invalid_directory_user_does_not_fail_the_search() {
    use ruma::api::IncomingResponseExt as _;

    let body = json!({
        "results": [
            {"user_id": "@first:example.org", "display_name": "First"},
            {"user_id": "@broken:not a server"},
            {"user_id": "@fine:example.org"},
        ],
        "limited": true,
    })
    .to_string();

    let response = super::lenient_user_directory::Response::try_from_http_response(
        http::Response::new(body.as_bytes()),
    )
    .expect("the search parses");
    let users: Vec<_> = super::directory_entries(&response.results)
        .into_iter()
        .map(|user| user.user_id)
        .collect();

    assert_eq!(users, ["@first:example.org", "@fine:example.org"]);
    assert!(response.limited);
}

async fn core_with(server: &MatrixMockServer, client: matrix_sdk::Client) -> Arc<Core> {
    crate::test_support::signed_in_core(server, client).await.0
}

async fn delayed_events_server() -> (MatrixMockServer, matrix_sdk::Client) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().no_server_versions().build().await;
    Mock::given(method("GET"))
        .and(path("/_matrix/client/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            json!({"versions": ["v1.13"], "unstable_features": {"org.matrix.msc4140": true}}),
        ))
        .mount(server.server())
        .await;
    (server, client)
}

#[tokio::test]
async fn a_server_without_the_delayed_events_capability_offers_no_scheduling() {
    let (server, client) = delayed_events_server().await;
    server
        .mock_get_homeserver_capabilities()
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"capabilities": {}})))
        .mount()
        .await;
    server
        .sync_joined_room(&client, room_id!("!nocap:example.org"))
        .await;
    let core = core_with(&server, client).await;

    assert!(
        !core
            .signed_in()
            .unwrap()
            .scheduling_supported()
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn a_stable_only_server_lists_what_this_device_scheduled() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().no_server_versions().build().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4140.stable", true)
        .ok()
        .mount()
        .await;
    server
        .mock_get_homeserver_capabilities()
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "capabilities": {"m.delayed_events": {"max_delay_ms": 86_400_000, "max_scheduled": 10}}
        })))
        .mount()
        .await;
    server.mock_room_state_encryption().plain().mount().await;
    let room_id = room_id!("!stable:example.org").to_owned();
    server.sync_joined_room(&client, &room_id).await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let event = |id: &str, since: u64| {
        json!({
            "delay_id": id, "room_id": room_id, "type": "m.room.message",
            "content": {"msgtype": "m.text", "body": id},
            "delay_ms": 5000, "delayed_since_ts": since
        })
    };
    let mut sent = event("sent", 1000);
    sent["finalised"] = json!({"event_id": "$sent", "finalised_ts": 6000});
    let lookups = [
        ("a-later", 200, event("a-later", 3000), 2),
        ("b-sooner", 200, event("b-sooner", 2000), 2),
        ("sent", 200, sent, 1),
        (
            "forgotten",
            404,
            json!({"errcode": "M_NOT_FOUND", "error": "gone"}),
            1,
        ),
    ];
    for (id, status, body, times) in lookups {
        Mock::given(method("PUT"))
            .and(path_regex(
                "^/_matrix/client/v3/rooms/.*/delayed_event/m.room.message/",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"delay_id": id})))
            .up_to_n_times(1)
            .mount(server.server())
            .await;
        Mock::given(method("GET"))
            .and(path(format!("/_matrix/client/v1/delayed_events/{id}")))
            .respond_with(ResponseTemplate::new(status).set_body_json(body))
            .expect(times)
            .mount(server.server())
            .await;
        let content = ruma::events::room::message::RoomMessageEventContent::text_plain(id);
        session
            .schedule_message(&room_id, content, 5000, None)
            .await
            .unwrap();
    }

    for _ in 0..2 {
        let listed = session.scheduled_messages(Some(&room_id)).await.unwrap();
        let ids: Vec<_> = listed.iter().map(|message| &*message.delay_id).collect();
        assert_eq!(ids, ["b-sooner", "a-later"]);
    }
}

#[tokio::test]
async fn a_delayed_state_event_carries_the_delay() {
    let (server, client) = delayed_events_server().await;
    let room_id = room_id!("!delayed:example.org");
    server.sync_joined_room(&client, room_id).await;
    Mock::given(method("PUT"))
        .and(path_regex(
            "/_matrix/client/unstable/org.matrix.msc4140/rooms/.*/delayed_event/com.example.state/.*",
        ))
        .and(body_json(
            json!({"delay_ms": 5000, "state_key": "key", "content": {"a": 1}}),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"delay_id": "d1"})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let delay_id = session
        .widget_send_delayed_event(
            &room_id.to_owned(),
            "com.example.state",
            Some("key".to_owned()),
            json!({"a": 1}),
            5000,
            None,
        )
        .await
        .unwrap();

    assert_eq!(delay_id, "d1");
}

#[tokio::test]
async fn encrypted_delayed_events_are_rejected() {
    let (server, client) = delayed_events_server().await;
    let room_id = room_id!("!sticky:example.org");
    server.sync_joined_room(&client, room_id).await;
    server
        .mock_room_state_encryption()
        .encrypted()
        .mount()
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let refused = session
        .widget_send_delayed_event(
            &room_id.to_owned(),
            "org.matrix.msc4143.rtc.member",
            None,
            json!({}),
            5000,
            Some(60_000),
        )
        .await;
    assert!(matches!(
        refused,
        Err(RpcError {
            code: RpcCode::EncryptedScheduleUnsupported,
            ..
        })
    ));

    let refused = session
        .widget_send_delayed_event(
            &room_id.to_owned(),
            "com.example.secret",
            None,
            json!({}),
            5000,
            Some(60_000),
        )
        .await;
    assert!(matches!(
        refused,
        Err(RpcError {
            code: RpcCode::EncryptedScheduleUnsupported,
            ..
        })
    ));
    let refused = session
        .widget_send_delayed_event(
            &room_id.to_owned(),
            "com.example.secret",
            None,
            json!({}),
            5000,
            None,
        )
        .await;
    assert!(matches!(
        refused,
        Err(RpcError {
            code: RpcCode::EncryptedScheduleUnsupported,
            ..
        })
    ));
}

#[tokio::test]
async fn a_sticky_event_carries_its_duration() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!sticky:example.org");
    server.sync_joined_room(&client, room_id).await;
    server.mock_room_state_encryption().plain().mount().await;
    Mock::given(method("PUT"))
        .and(path_regex(
            "/_matrix/client/v3/rooms/.*/send/com.example.sticky/.*",
        ))
        .and(query_param(
            "org.matrix.msc4354.sticky_duration_ms",
            "30000",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"event_id": "$sticky"})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let sent = session
        .widget_send_sticky_event(&room_id.to_owned(), "com.example.sticky", json!({}), 30_000)
        .await
        .unwrap();

    assert_eq!(sent, "$sticky");
}

#[tokio::test]
async fn restarting_a_delayed_event_posts_the_restart_action() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    Mock::given(method("POST"))
        .and(path_regex(
            "/_matrix/client/unstable/org.matrix.msc4140/delayed_events/d3/restart",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    session
        .restart_delayed_event(crate::api::widgets::RestartDelayedEventParams {
            delay_id: "d3".to_owned(),
        })
        .await
        .unwrap();
}

#[tokio::test]
async fn relations_come_back_with_their_room_id_and_the_event_type_filter() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!relations:example.org");
    server.sync_joined_room(&client, room_id).await;
    Mock::given(method("GET"))
        .and(path_regex(
            "/_matrix/client/v1/rooms/.*/relations/.*/m.thread",
        ))
        .and(query_param("limit", "5"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chunk": [
                {"type": "m.room.message", "event_id": "$a", "content": {}},
                {"type": "m.reaction", "event_id": "$b", "content": {}},
            ],
            "next_batch": "next"
        })))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let relations = session
        .room_event_relations(
            &room_id.to_owned(),
            &"$parent".try_into().unwrap(),
            RelationsFilter {
                rel_type: Some("m.thread"),
                event_type: Some("m.room.message"),
                from: None,
                to: None,
                limit: Some(5),
                direction: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(relations.chunk.len(), 1);
    assert_eq!(relations.chunk[0]["event_id"], "$a");
    assert_eq!(relations.chunk[0]["room_id"], room_id.as_str());
    assert_eq!(relations.next_batch.as_deref(), Some("next"));
    assert!(relations.prev_batch.is_none());
}

#[tokio::test]
async fn the_livekit_requests_carry_the_widget_body_verbatim() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let request = json!({"room_id": "!r:example.org", "slot_id": "m.call#ROOM", "extra": [1, 2]});
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/io.element.msc4195/rtc/livekit/get_token",
        ))
        .and(body_json(request.clone()))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"jwt": "token"})))
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path(
            "/_matrix/client/unstable/io.element.msc4195/rtc/livekit/delegate_delayed_leave",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    assert_eq!(
        session
            .rtc_livekit(RtcLivekitEndpoint::GetToken, &request)
            .await
            .unwrap(),
        json!({"jwt": "token"})
    );
    assert_eq!(
        session
            .rtc_livekit(RtcLivekitEndpoint::DelegateDelayedLeave, &json!({}))
            .await
            .unwrap(),
        json!({})
    );
}

#[tokio::test]
async fn a_missing_livekit_endpoint_reads_as_unsupported() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    Mock::given(method("POST"))
        .respond_with(
            ResponseTemplate::new(404).set_body_json(
                json!({"errcode": "M_UNRECOGNIZED", "error": "Unrecognized request"}),
            ),
        )
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let result = session
        .rtc_livekit(RtcLivekitEndpoint::GetToken, &json!({}))
        .await;

    assert!(matches!(
        result,
        Err(RpcError {
            code: RpcCode::Unsupported,
            ..
        })
    ));
}

#[tokio::test]
async fn a_clear_to_device_message_goes_out_in_one_request_and_internal_types_are_dropped() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    Mock::given(method("PUT"))
        .and(path_regex(
            "/_matrix/client/v3/sendToDevice/com.example.ping/.*",
        ))
        .and(body_json(
            json!({"messages": {"@a:example.org": {"*": {"n": 1}}}}),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    session
        .widget_send_to_device(
            "com.example.ping",
            false,
            json!({"@a:example.org": {"*": {"n": 1}}}),
        )
        .await
        .unwrap();

    session
        .widget_send_to_device(
            "m.room_key_request",
            false,
            json!({"@a:example.org": {"*": {}}}),
        )
        .await
        .unwrap();
}

#[tokio::test]
async fn an_encrypted_to_device_message_to_an_unknown_device_sends_nothing() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    session
        .widget_send_to_device(
            "com.example.ping",
            true,
            json!({"@a:example.org": {"DEVICE": {"n": 1}}}),
        )
        .await
        .unwrap();
}

#[tokio::test]
async fn the_feed_forwards_synced_events_only_while_it_is_on() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, mut events) = Core::new("widgets", Box::new(MemorySessionStore::default()));
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.watch_widget_feed();
    let room_id = room_id!("!feed:example.org");
    let event = |id: &str| {
        ruma::serde::Raw::new(&json!({
            "type": "com.example.thing", "event_id": id, "sender": "@a:example.org",
            "origin_server_ts": 1, "content": {}
        }))
        .unwrap()
        .cast_unchecked::<ruma::events::AnySyncTimelineEvent>()
    };

    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_timeline_event(event("$off")),
        )
        .await;
    tokio::time::timeout(Duration::from_millis(200), events.recv())
        .await
        .unwrap_err();

    core.set_widget_feed(true);
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_timeline_event(event("$on")),
        )
        .await;
    let forwarded = tokio::time::timeout(Duration::from_secs(1), async {
        loop {
            if let Some(CoreEvent::WidgetRoomEvent { event }) = events.recv().await {
                break event;
            }
        }
    })
    .await
    .expect("a forwarded event");
    assert_eq!(forwarded["event_id"], "$on");
    assert_eq!(forwarded["room_id"], room_id.as_str());
}

#[tokio::test]
async fn the_feed_forwards_sticky_events_once_whichever_way_they_sync() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = server
        .sync_joined_room(&client, room_id!("!sticky:example.org"))
        .await;
    let (core, mut events) = Core::new("widgets", Box::new(MemorySessionStore::default()));
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    core.signed_in().unwrap().watch_widget_feed();
    core.set_widget_feed(true);
    tokio::task::yield_now().await;

    let member = |id: &str, key: &str, joined: bool| {
        let mut content = json!({"msc4354_sticky_key": key});
        if joined {
            content["application"] = json!("m.call");
        }
        json!({
            "type": "m.rtc.member", "event_id": id, "sender": "@a:example.org",
            "origin_server_ts": crate::now_ms(), "content": content,
            "msc4354_sticky": {"duration_ms": 600_000}
        })
    };
    crate::test_support::sticky_update(&room, vec![member("$join", "a", true)]).await;
    crate::test_support::sticky_update(&room, vec![member("$leave", "a", false)]).await;
    crate::test_support::sliding_timeline(&room, vec![member("$timeline", "b", true)]).await;

    let mut forwarded = Vec::new();
    while let Ok(Some(event)) =
        tokio::time::timeout(Duration::from_millis(300), events.recv()).await
    {
        if let CoreEvent::WidgetRoomEvent { event } = event {
            assert_eq!(event["room_id"], room.room_id().as_str());
            forwarded.push(event["event_id"].as_str().unwrap().to_owned());
        }
    }
    assert_eq!(forwarded, ["$join", "$leave", "$timeline"]);
}

#[tokio::test]
async fn a_widget_state_change_tells_the_room_to_reload_its_widgets() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, mut events) = Core::new("widgets", Box::new(MemorySessionStore::default()));
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.watch_room_widgets();
    let room_id = room_id!("!widgetstate:example.org");

    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_state_event(
                ruma::serde::Raw::new(&json!({
                    "type": "im.vector.modular.widgets", "state_key": "doom",
                    "event_id": "$widget", "sender": "@a:example.org", "origin_server_ts": 1,
                    "content": {"type": "m.custom", "url": "https://doom.example/", "name": "Doom"}
                }))
                .unwrap()
                .cast_unchecked(),
            ),
        )
        .await;

    let changed = tokio::time::timeout(Duration::from_secs(1), async {
        loop {
            if let Some(CoreEvent::RoomWidgetsChanged { room_id }) = events.recv().await {
                break room_id;
            }
        }
    })
    .await
    .expect("a widgets change");
    assert_eq!(changed, room_id);
}

#[tokio::test]
async fn the_integration_manager_page_carries_a_scalar_token_from_the_openid_exchange() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let uri = server.server().uri();
    Mock::given(method("GET"))
        .and(path("/.well-known/matrix/client"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "m.integrations": {"managers": [
                {"api_url": format!("{uri}/scalar/api"), "ui_url": format!("{uri}/scalar?theme=dark")}
            ]}
        })))
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/account_data/m.widgets",
        ))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(json!({"errcode": "M_NOT_FOUND", "error": "Not found"})),
        )
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/openid/request_token",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "access_token": "openid", "token_type": "Bearer",
            "matrix_server_name": "example.org", "expires_in": 3600
        })))
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path("/scalar/api/register"))
        .and(body_json(json!({
            "access_token": "openid", "token_type": "Bearer",
            "matrix_server_name": "example.org", "expires_in": 3600
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"scalar_token": "s3"})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let url = session
        .integration_manager_url(&room_id!("!room:example.org").to_owned())
        .await
        .unwrap();

    assert_eq!(
        url,
        format!("{uri}/scalar?theme=dark&scalar_token=s3&room_id=%21room%3Aexample.org")
    );
}

#[test]
fn pending_policies_skip_accepted_urls_and_prefer_english() {
    let terms = json!({"policies": {
        "privacy": {
            "version": "1",
            "en": {"name": "Privacy", "url": "https://im/privacy-en"},
            "fr": {"name": "Confidentialité", "url": "https://im/privacy-fr"}
        },
        "tos": {"version": "2", "fr": {"name": "Conditions", "url": "https://im/tos-fr"}},
        "old": {"version": "1", "en": {"name": "Old", "url": "https://im/old"}}
    }});

    let pending = super::pending_policies(&terms, &["https://im/old".to_owned()]);

    let mut urls: Vec<_> = pending.iter().map(|policy| policy.url.as_str()).collect();
    urls.sort_unstable();
    assert_eq!(urls, ["https://im/privacy-en", "https://im/tos-fr"]);
    assert!(pending.iter().any(|policy| policy.name == "Privacy"));
}

#[tokio::test]
async fn accepting_integration_manager_terms_signs_with_the_scalar_token_and_remembers_it() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let uri = server.server().uri();
    Mock::given(method("GET"))
        .and(path("/.well-known/matrix/client"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "m.integrations": {"managers": [
                {"api_url": format!("{uri}/scalar/api"), "ui_url": format!("{uri}/scalar")}
            ]}
        })))
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/account_data/m.(widgets|accepted_terms)",
        ))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(json!({"errcode": "M_NOT_FOUND", "error": "Not found"})),
        )
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/openid/request_token",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "access_token": "openid", "token_type": "Bearer",
            "matrix_server_name": "example.org", "expires_in": 3600
        })))
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path("/scalar/api/register"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"scalar_token": "s3"})))
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path("/scalar/api/_matrix/integrations/v1/terms"))
        .and(header("Authorization", "Bearer s3"))
        .and(body_json(json!({"user_accepts": ["https://im/tos"]})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("PUT"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/account_data/m.accepted_terms",
        ))
        .and(body_json(json!({"accepted": ["https://im/tos"]})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    session
        .accept_integration_manager_terms(vec!["https://im/tos".to_owned()])
        .await
        .unwrap();
}

#[tokio::test]
async fn terms_the_account_lists_are_signed_with_a_manager_that_never_saw_them() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let uri = server.server().uri();
    Mock::given(method("GET"))
        .and(path("/.well-known/matrix/client"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "m.integrations": {"managers": [
                {"api_url": format!("{uri}/scalar/api"), "ui_url": format!("{uri}/scalar")}
            ]}
        })))
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/account_data/m.widgets",
        ))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(json!({"errcode": "M_NOT_FOUND", "error": "Not found"})),
        )
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/account_data/m.accepted_terms",
        ))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"accepted": ["https://im/tos"]})),
        )
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/openid/request_token",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "access_token": "openid", "token_type": "Bearer",
            "matrix_server_name": "example.org", "expires_in": 3600
        })))
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path("/scalar/api/register"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"scalar_token": "s3"})))
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path("/scalar/api/_matrix/integrations/v1/terms"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"policies": {
                "tos": {"version": "1", "en": {"name": "Terms", "url": "https://im/tos"}}
            }})),
        )
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path("/scalar/api/account"))
        .and(query_param("scalar_token", "s3"))
        .respond_with(ResponseTemplate::new(403).set_body_json(json!({
            "errcode": "M_TERMS_NOT_SIGNED", "error": "Terms not signed"
        })))
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path("/scalar/api/_matrix/integrations/v1/terms"))
        .and(header("Authorization", "Bearer s3"))
        .and(body_json(json!({"user_accepts": ["https://im/tos"]})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("PUT"))
        .and(path_regex(
            "/_matrix/client/v3/user/.*/account_data/m.accepted_terms",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .mount(server.server())
        .await;
    let core = core_with(&server, client).await;
    let session = core.signed_in().unwrap();

    let pending = session.integration_manager_terms().await.unwrap();

    assert_eq!(pending, Vec::new());
    let url = session
        .integration_manager_url(&room_id!("!room:example.org").to_owned())
        .await
        .unwrap();
    assert!(url.contains("scalar_token=s3"));
}
