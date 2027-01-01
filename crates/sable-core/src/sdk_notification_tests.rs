use crate::test_support::{get_match, put_match, raw};
use std::{sync::Arc, time::Duration};

use matrix_sdk::{
    Client, Room,
    ruma::{
        MilliSecondsSinceUnixEpoch, event_id,
        push::{Action, PredefinedOverrideRuleId, RuleKind, Ruleset, Tweak},
        room_id, user_id,
    },
    test_utils::mocks::MatrixMockServer,
};
use matrix_sdk_test::{
    InvitedRoomBuilder, JoinedRoomBuilder, User, event_factory::EventFactory, stripped_state_event,
};
use matrix_sdk_ui::notification_client::{NotificationClient, NotificationProcessSetup};
use matrix_sdk_ui::sync_service::SyncService;
use rstest::rstest;
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedReceiver;
use wiremock::{
    Mock, ResponseTemplate,
    matchers::{body_json, method, path_regex},
};

use crate::{
    Core,
    api::notifications::InboxFilter,
    inbox::InboxScope,
    notifications,
    protocol::{CoreEvent, NotificationView},
    session::Session,
    store::MemorySessionStore,
};
/// The default rules of a server without MSC4563.
fn legacy_rules(user_id: &ruma::UserId) -> Ruleset {
    let mut rules = Ruleset::server_default(user_id);
    for rule_id in [
        ".eu.cyrneko.msc4563.direct",
        ".eu.cyrneko.msc4563.encrypted_direct",
    ] {
        rules.underride.shift_remove(rule_id);
    }
    rules
}

async fn watching(
    server: &MatrixMockServer,
    client: &Client,
) -> (Arc<Core>, UnboundedReceiver<CoreEvent>) {
    let (core, events) = Core::new("notifications", Box::new(MemorySessionStore::default()));
    crate::test_support::set_session(
        &core,
        Some(Session {
            account_id: "notifications".to_owned(),
            client: client.clone(),
            sync_service: Arc::new(SyncService::builder(client.clone()).build().await.unwrap()),
            homeserver: server.server().uri(),
            state: Arc::default(),
        }),
    );
    let session = core.signed_in().unwrap();
    session.watch_notifications().await;
    (core, events)
}
async fn next_notification(events: &mut UnboundedReceiver<CoreEvent>) -> NotificationView {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if let CoreEvent::Notification { notification } = events.recv().await.unwrap() {
                return notification;
            }
        }
    })
    .await
    .expect("a foreground notification")
}

#[tokio::test]
async fn stripped_invite_notifies_without_an_invented_event_id() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    for room_id in [
        room_id!("!invite:example.org"),
        room_id!("!invite-again:example.org"),
    ] {
        let own = client.user_id().unwrap();
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_invited_room(InvitedRoomBuilder::new(room_id).add_state_bulk([
                    stripped_state_event!({
                        "type": "m.room.member", "sender": User::Alice, "state_key": User::Alice,
                        "content": { "membership": "join", "displayname": "Alice" }
                    }),
                    stripped_state_event!({
                        "type": "m.room.member", "sender": User::Alice, "state_key": own,
                        "content": { "membership": "invite", "is_direct": true }
                    }),
                ]));
            })
            .await;
        let view = next_notification(&mut events).await;
        assert_eq!(view.room_id, room_id);
        assert_eq!(view.event_id, None);
        assert_eq!(view.sender, User::Alice);
        assert_eq!(view.sender_name.as_deref(), Some("Alice"));
        assert_eq!(view.body, "invited you");
        assert!(view.is_direct);
        session.state().session_tasks.lock().clear();
        session.watch_notifications().await;
    }
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn a_replayed_invite_alerts_once() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let own = client.user_id().unwrap().to_owned();
    let invite = |room_id: &ruma::RoomId| {
        InvitedRoomBuilder::new(room_id).add_state_event(stripped_state_event!({
            "type": "m.room.member", "sender": User::Alice, "state_key": own,
            "content": { "membership": "invite" }
        }))
    };
    let known = room_id!("!known:example.org");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_invited_room(invite(known));
        })
        .await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let fresh = room_id!("!fresh:example.org");
    for _ in 0..2 {
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_invited_room(invite(known));
                builder.add_invited_room(invite(fresh));
            })
            .await;
    }
    let after = room_id!("!after:example.org");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_invited_room(invite(after));
        })
        .await;
    assert_eq!(next_notification(&mut events).await.room_id, fresh);
    assert_eq!(next_notification(&mut events).await.room_id, after);
    session.state().session_tasks.lock().clear();
}

fn synced_event(
    event_type: &str,
    content: &Value,
) -> ruma::serde::Raw<ruma::events::AnySyncTimelineEvent> {
    raw(&json!({
        "type": event_type, "event_id": "$event", "sender": User::Bob,
        "origin_server_ts": MilliSecondsSinceUnixEpoch::now(), "content": content
    }))
}

async fn room_with_bob(server: &MatrixMockServer, client: &Client, direct: bool) -> Room {
    let room_id = room_id!("!synced:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    let factory = EventFactory::new().room(room_id).sender(User::Bob);
    let own = client.user_id().unwrap();
    let mut rules = Ruleset::server_default(own);
    rules
        .insert(
            ruma::push::NewPushRule::Underride(ruma::push::NewConditionalPushRule::new(
                "stickers".to_owned(),
                vec![ruma::push::PushCondition::EventMatch(
                    ruma::push::EventMatchConditionData::new(
                        "type".to_owned(),
                        "m.sticker".to_owned(),
                    ),
                )],
                vec![Action::Notify],
            )),
            None,
            None,
        )
        .unwrap();
    server
        .mock_sync()
        .ok_and_run(client, |builder| {
            builder.add_global_account_data(factory.push_rules(rules));
            if direct {
                builder.add_global_account_data(
                    factory
                        .direct()
                        .add_user(ruma::OwnedUserId::from(User::Bob), room_id),
                );
            }
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .add_state_event(factory.member(own))
                    .add_state_event(
                        factory
                            .member(User::Bob)
                            .display_name("Bob")
                            .avatar_url(ruma::mxc_uri!("mxc://example.org/bob")),
                    )
                    .add_state_event(factory.power_levels()),
            );
        })
        .await;
    client.get_room(room_id).unwrap()
}

#[rstest]
#[case::text("m.room.message", json!({"msgtype": "m.text", "body": "hello"}))]
#[case::html("m.room.message", json!({"msgtype": "m.text", "body": "hello", "format": "org.matrix.custom.html", "formatted_body": "<b>hello</b>"}))]
#[case::image("m.room.message", json!({"msgtype": "m.image", "body": "cat.png", "url": "mxc://example.org/cat"}))]
#[case::sticker("m.sticker", json!({"body": "wave", "url": "mxc://example.org/wave", "info": {}}))]
#[case::reply("m.room.message", json!({
    "msgtype": "m.text", "body": "> <@alice:example.org> before\n\nafter",
    "format": "org.matrix.custom.html",
    "formatted_body": "<mx-reply><blockquote>before</blockquote></mx-reply>after",
    "m.relates_to": {"m.in_reply_to": {"event_id": "$before"}}
}))]
#[case::persona("m.room.message", json!({
    "msgtype": "m.text", "body": "hello",
    "com.beeper.per_message_profile": {"id": "a", "displayname": "Persona", "avatar_url": "mxc://example.org/persona"}
}))]
#[case::mention("m.room.message", json!({
    "msgtype": "m.text", "body": "hello", "m.mentions": {"user_ids": ["@example:localhost"]}
}))]
#[tokio::test]
async fn a_synced_event_alerts_as_a_fetched_one_does(
    #[case] event_type: &str,
    #[case] content: Value,
    #[values(false, true)] direct: bool,
) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = room_with_bob(&server, &client, direct).await;
    let (core, _events) = watching(&server, &client).await;
    let event = synced_event(event_type, &content);
    get_match(&server, "/context/")
        .json(json!({
            "event": event, "events_before": [], "events_after": [],
            "state": [], "start": "s", "end": "e"
        }))
        .await;
    let setup = NotificationProcessSetup::SingleProcess {
        sync_service: core.signed_in().unwrap().sync_service(),
    };
    let notifications = NotificationClient::new(client.clone(), setup)
        .await
        .unwrap();
    let nicknames = core.nicknames();
    let actions = room.event_push_actions(&event).await.unwrap().unwrap();

    let synced = notifications::synced_notification(
        &room,
        &event,
        &event.deserialize().unwrap(),
        &actions,
        &nicknames,
    )
    .await
    .unwrap();
    let fetched = notifications::fetched_notification(
        &notifications,
        &room,
        event_id!("$event"),
        false,
        &nicknames,
    )
    .await
    .unwrap();

    assert_eq!(
        serde_json::to_value(synced).unwrap(),
        serde_json::to_value(fetched).unwrap()
    );
}

#[rstest]
#[case::encrypted("m.room.encrypted", json!({
    "algorithm": "m.megolm.v1.aes-sha2", "ciphertext": "a", "session_id": "b"
}), json!({}), User::Bob)]
#[case::unknown_sender("m.room.message", json!({"msgtype": "m.text", "body": "hello"}), json!({}), User::Carol)]
#[case::deleted("m.room.message", json!({}), json!({"redacted_because": {
    "type": "m.room.redaction", "event_id": "$redaction", "sender": User::Bob,
    "origin_server_ts": 1, "content": {}, "redacts": "$event"
}}), User::Bob)]
#[tokio::test]
async fn an_event_sync_says_too_little_about_is_left_to_the_server(
    #[case] event_type: &str,
    #[case] content: Value,
    #[case] unsigned: Value,
    #[case] sender: User,
) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = room_with_bob(&server, &client, false).await;
    let event: ruma::serde::Raw<ruma::events::AnySyncTimelineEvent> = raw(&json!({
        "type": event_type, "event_id": "$event", "sender": sender,
        "origin_server_ts": MilliSecondsSinceUnixEpoch::now(), "content": content,
        "unsigned": unsigned
    }));

    let synced = notifications::synced_notification(
        &room,
        &event,
        &event.deserialize().unwrap(),
        &[Action::Notify],
        &crate::nicknames::Nicknames::default(),
    )
    .await;

    assert!(synced.is_none());
}

#[tokio::test]
async fn a_synced_message_alerts_without_asking_the_server() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = room_with_bob(&server, &client, true).await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(
                JoinedRoomBuilder::new(room.room_id())
                    .set_unread_notifications_count(
                        json!({"notification_count": 1, "highlight_count": 0}),
                    )
                    .add_timeline_event(synced_event(
                        "m.room.message",
                        &json!({"msgtype": "m.text", "body": "hello"}),
                    )),
            );
        })
        .await;

    let view = next_notification(&mut events).await;

    assert_eq!(view.body, "hello");
    assert_eq!(view.sender_name.as_deref(), Some("Bob"));
    let requests = server.server().received_requests().await.unwrap();
    assert!(
        requests
            .iter()
            .all(|request| !request.url.path().contains("/context/"))
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn a_replayed_message_alerts_once() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!replay:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id)
                .add_state_event(factory.member(client.user_id().unwrap()))
                .add_state_event(factory.power_levels()),
        )
        .await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    rules
        .insert(
            ruma::push::NewPushRule::Room(ruma::push::NewSimplePushRule::new(
                room_id.to_owned(),
                vec![Action::Notify],
            )),
            None,
            None,
        )
        .unwrap();

    let message = |event_id: &str, body: &str| {
        json!({
            "type": "m.room.message", "event_id": event_id, "room_id": room_id,
            "sender": User::Alice, "origin_server_ts": MilliSecondsSinceUnixEpoch::now(),
            "content": { "msgtype": "m.text", "body": body }
        })
    };
    for (event_id, body) in [("$one", "first"), ("$two", "second")] {
        get_match(
            &server,
            format!(r"/context/.*{}$", event_id.trim_start_matches('$')),
        )
        .json(json!({
            "event": message(event_id, body), "events_before": [], "events_after": [],
            "state": [], "start": "s", "end": "e"
        }))
        .await;
    }

    for (event_id, body) in [("$one", "first"), ("$one", "first"), ("$two", "second")] {
        let message = message(event_id, body);
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_global_account_data(factory.push_rules(rules.clone()));
                builder.add_joined_room(
                    JoinedRoomBuilder::new(room_id)
                        .set_unread_notifications_count(
                            json!({"notification_count": 1, "highlight_count": 0}),
                        )
                        .add_timeline_event(
                            ruma::serde::Raw::new(&message)
                                .unwrap()
                                .cast_unchecked::<ruma::events::AnySyncTimelineEvent>(),
                        ),
                );
            })
            .await;
    }

    assert_eq!(
        next_notification(&mut events)
            .await
            .event_id
            .map(|event_id| event_id.to_string()),
        Some("$one".to_owned())
    );
    assert_eq!(
        next_notification(&mut events)
            .await
            .event_id
            .map(|event_id| event_id.to_string()),
        Some("$two".to_owned()),
        "the replayed event must not alert a second time"
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn a_message_delivered_late_by_a_resumed_sync_does_not_alert() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!late:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id)
                .add_state_event(factory.member(client.user_id().unwrap()))
                .add_state_event(factory.power_levels()),
        )
        .await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let rules = Ruleset::server_default(client.user_id().unwrap());
    let long_ago = MilliSecondsSinceUnixEpoch::from_system_time(
        std::time::SystemTime::now() - Duration::from_secs(600),
    )
    .unwrap();
    let message = |event_id: &str, sent: MilliSecondsSinceUnixEpoch| {
        json!({
            "type": "m.room.message", "event_id": event_id, "room_id": room_id,
            "sender": User::Alice, "origin_server_ts": sent,
            "content": { "msgtype": "m.text", "body": event_id }
        })
    };
    for (event_id, sent) in [
        ("$late", long_ago),
        ("$live", MilliSecondsSinceUnixEpoch::now()),
    ] {
        let event = message(event_id, sent);
        get_match(
            &server,
            format!(r"/context/.*{}$", event_id.trim_start_matches('$')),
        )
        .json(json!({
            "event": event, "events_before": [], "events_after": [],
            "state": [], "start": "s", "end": "e"
        }))
        .await;
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_global_account_data(factory.push_rules(rules.clone()));
                builder.add_joined_room(
                    JoinedRoomBuilder::new(room_id)
                        .set_unread_notifications_count(
                            json!({"notification_count": 1, "highlight_count": 0}),
                        )
                        .add_timeline_event(
                            ruma::serde::Raw::new(&event)
                                .unwrap()
                                .cast_unchecked::<ruma::events::AnySyncTimelineEvent>(),
                        ),
                );
            })
            .await;
    }

    assert_eq!(
        next_notification(&mut events)
            .await
            .event_id
            .map(|event_id| event_id.to_string()),
        Some("$live".to_owned()),
        "a message from before the gap is a catch-up, not an arrival"
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "one sequential flow kept in a single function"
)]
async fn an_existing_bridge_status_rule_is_respected() {
    use matrix_sdk::ruma::push::{Action, NewPushRule, NewSimplePushRule, Ruleset};
    use matrix_sdk::ruma::{
        event_id,
        events::receipt::{ReceiptThread, ReceiptType},
    };

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!signal:example.org");
    let bot = user_id!("@signalbot:example.org");
    let factory = EventFactory::new().room(room_id).sender(bot);
    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    rules
        .insert(
            NewPushRule::Room(NewSimplePushRule::new(
                room_id.to_owned(),
                vec![Action::Notify],
            )),
            None,
            None,
        )
        .unwrap();
    rules.override_.insert(serde_json::from_value(json!({
        "rule_id":"my-bridge-status", "default":false, "enabled":true,
        "conditions":[{"kind":"event_match", "key":"type", "pattern":"com.beeper.message_send_status"}],
        "actions":[],
    })).unwrap());
    server.mock_room_state_encryption().plain().mount().await;
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(factory.push_rules(rules.clone()));
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .add_state_event(factory.member(client.user_id().unwrap()))
                    .add_state_event(factory.member(bot))
                    .add_state_event(factory.power_levels())
                    .add_timeline_event(factory.text_msg("read").event_id(event_id!("$read")))
                    .add_receipt(
                        factory
                            .read_receipts()
                            .add(
                                event_id!("$read"),
                                client.user_id().unwrap(),
                                ReceiptType::Read,
                                ReceiptThread::Unthreaded,
                            )
                            .into_event(),
                    ),
            );
        })
        .await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();

    for (event_id, event_type, content, unread) in [
        (
            "$status",
            "com.beeper.message_send_status",
            json!({"status": "SUCCESS", "m.relates_to": {
                "rel_type": "m.reference", "event_id": "$outgoing"
            }}),
            0,
        ),
        (
            "$message",
            "m.room.message",
            json!({"msgtype": "m.text", "body": "hello from Signal"}),
            1,
        ),
    ] {
        let event = json!({
            "type": event_type, "event_id": event_id, "room_id": room_id,
            "sender": bot, "origin_server_ts": MilliSecondsSinceUnixEpoch::now(),
            "content": content
        });
        get_match(
            &server,
            format!(r"/context/.*{}$", event_id.trim_start_matches('$')),
        )
        .json(json!({
            "event": event, "events_before": [], "events_after": [],
            "state": [], "start": "s", "end": "e"
        }))
        .await;
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_global_account_data(factory.push_rules(rules.clone()));
                builder.add_joined_room(
                    JoinedRoomBuilder::new(room_id).add_timeline_event(
                        ruma::serde::Raw::new(&event)
                            .unwrap()
                            .cast_unchecked::<ruma::events::AnySyncTimelineEvent>(),
                    ),
                );
            })
            .await;
        let item =
            matrix_sdk_ui::room_list_service::RoomListItem::from(client.get_room(room_id).unwrap());
        assert_eq!(item.num_unread_notifications(), u64::from(unread));
        assert_eq!(
            crate::room_view::unread_counts(&item, Some(event_id.try_into().unwrap()), false),
            (unread, 0)
        );
    }

    let notification = next_notification(&mut events).await;
    assert_eq!(
        notification.event_id.as_deref(),
        Some(event_id!("$message"))
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn a_message_alerts_when_the_server_reports_no_counts() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!synapse:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id)
                .add_state_event(factory.member(client.user_id().unwrap()))
                .add_state_event(factory.power_levels()),
        )
        .await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    rules
        .insert(
            ruma::push::NewPushRule::Room(ruma::push::NewSimplePushRule::new(
                room_id.to_owned(),
                vec![Action::Notify],
            )),
            None,
            None,
        )
        .unwrap();
    let message = json!({
        "type": "m.room.message", "event_id": "$fresh", "room_id": room_id,
        "sender": User::Alice, "origin_server_ts": MilliSecondsSinceUnixEpoch::now(),
        "content": { "msgtype": "m.text", "body": "hello" }
    });
    get_match(&server, r"/context/.*fresh$")
        .json(json!({
            "event": message, "events_before": [], "events_after": [],
            "state": [], "start": "s", "end": "e"
        }))
        .await;
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(factory.push_rules(rules.clone()));
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .set_unread_notifications_count(
                        json!({"notification_count": 0, "highlight_count": 0}),
                    )
                    .add_timeline_event(
                        ruma::serde::Raw::new(&message)
                            .unwrap()
                            .cast_unchecked::<ruma::events::AnySyncTimelineEvent>(),
                    ),
            );
        })
        .await;

    assert_eq!(
        next_notification(&mut events)
            .await
            .event_id
            .map(|event_id| event_id.to_string()),
        Some("$fresh".to_owned())
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "one sequential flow kept in a single function"
)]
async fn sticker_notifications_do_not_block_sync_or_reappear_after_reading() {
    for mark_read in [false, true] {
        let server = MatrixMockServer::new().await;
        let client = server.client_builder().build().await;
        let room_id = room_id!("!stickers:example.org");
        server.mock_room_state_encryption().plain().mount().await;
        let factory = EventFactory::new().room(room_id).sender(User::Alice);
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_state_event(factory.member(client.user_id().unwrap()))
                    .add_state_event(factory.power_levels()),
            )
            .await;
        let (core, mut events) = watching(&server, &client).await;
        let session = core.signed_in().unwrap();
        let mut rules = Ruleset::server_default(client.user_id().unwrap());
        rules
            .insert(
                ruma::push::NewPushRule::Room(ruma::push::NewSimplePushRule::new(
                    room_id.to_owned(),
                    vec![Action::Notify],
                )),
                None,
                None,
            )
            .unwrap();
        let sent = MilliSecondsSinceUnixEpoch::now();
        let event = json!({
            "type": "m.sticker", "event_id": "$sticker", "room_id": room_id,
            "sender": User::Alice, "origin_server_ts": sent,
            "content": { "body": "wave", "url": "mxc://example.org/wave", "info": { "w": 1, "h": 1, "mimetype": "image/png", "size": 1 } }
        });
        let requested = Arc::new(tokio::sync::Notify::new());
        let context_requested = requested.clone();
        let response = ResponseTemplate::new(200)
        .set_delay(Duration::from_secs(2))
        .set_body_json(json!({
            "event": event, "events_before": [], "events_after": [], "state": [], "start": "s", "end": "e"
        }));
        get_match(&server, r"/_matrix/client/v3/rooms/.*/context/.*")
            .once()
            .with(move |_: &wiremock::Request| {
                context_requested.notify_one();
                response.clone()
            })
            .await;
        tokio::time::timeout(
            Duration::from_millis(500),
            server.mock_sync().ok_and_run(&client, |builder| {
                builder.add_global_account_data(factory.push_rules(rules.clone()));
                builder.add_joined_room(
                    JoinedRoomBuilder::new(room_id)
                        .set_unread_notifications_count(
                            json!({"notification_count": 1, "highlight_count": 0}),
                        )
                        .add_timeline_event(
                            ruma::serde::Raw::new(&event)
                                .unwrap()
                                .cast_unchecked::<ruma::events::AnySyncTimelineEvent>(),
                        ),
                );
            }),
        )
        .await
        .expect("sync must finish before the slow context lookup");
        tokio::time::timeout(Duration::from_secs(1), requested.notified())
            .await
            .unwrap();
        let invite_room = room_id!("!after-context:example.org");
        if mark_read {
            tokio::time::timeout(Duration::from_millis(500), server.mock_sync().ok_and_run(&client, |builder| {
            builder.add_joined_room(JoinedRoomBuilder::new(room_id)
                .set_unread_notifications_count(json!({"notification_count": 0, "highlight_count": 0}))
                .add_receipt(factory.read_receipts().add_with_timestamp(
                    matrix_sdk::ruma::event_id!("$sticker"),
                    client.user_id().unwrap(),
                    ruma::events::receipt::ReceiptType::Read,
                    ruma::events::receipt::ReceiptThread::Unthreaded,
                    Some(MilliSecondsSinceUnixEpoch::now()),
                ).into_event()));
            builder.add_invited_room(InvitedRoomBuilder::new(invite_room).add_state_event(stripped_state_event!({
                "type": "m.room.member", "sender": User::Alice, "state_key": client.user_id().unwrap(),
                "content": { "membership": "invite" }
            })));
        })).await.expect("read sync completes before context response");
            assert!(notifications::is_read(&client.get_room(room_id).unwrap(), sent).await);
        }
        let view = next_notification(&mut events).await;
        if mark_read {
            assert_eq!(
                view.room_id, invite_room,
                "the stale sticker notification must be suppressed"
            );
            assert!(view.event_id.is_none());
        } else {
            assert_eq!(
                view.event_id.as_deref().map(ToString::to_string).as_deref(),
                Some("$sticker")
            );
            assert_eq!(view.body, "sent a sticker");
        }
        session.state().session_tasks.lock().clear();
    }
}

#[tokio::test]
async fn an_encrypted_room_defaults_to_the_rule_its_decrypted_messages_hit() {
    use matrix_sdk::ruma::push::{PredefinedUnderrideRuleId, RuleKind, Ruleset};

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!settings:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    rules
        .set_actions(
            RuleKind::Underride,
            PredefinedUnderrideRuleId::Message.as_str(),
            vec![],
        )
        .unwrap();
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(factory.push_rules(rules.clone()));
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id).add_state_event(factory.room_encryption()),
            );
        })
        .await;
    let room = client.get_room(room_id).unwrap();
    assert!(room.encryption_state().is_encrypted());

    let rules = crate::push_rules::PushRules::load(&client).await.snapshot();
    let direct = notifications::uses_direct_push_rules(&rules, &room);
    let result = crate::push_rules::room_settings(&rules, room_id, direct);

    assert!(result.room.is_none());
    assert_eq!(
        serde_json::to_value(result.default).unwrap(),
        json!("mentions")
    );
}

#[tokio::test]
async fn a_second_room_mode_change_before_the_sync_echo_still_lands() {
    use crate::protocol::NotificationModeView;
    use crate::push_rules::{PushRules, plan_room_mode, room_mode};

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!rapid:example.org");
    for verb in ["PUT", "DELETE"] {
        Mock::given(method(verb))
            .and(path_regex(r"/_matrix/client/v3/pushrules/global/.*"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .mount(server.server())
            .await;
    }
    let rules = PushRules::load(&client).await;

    rules
        .apply(plan_room_mode(room_id, Some(NotificationModeView::Mute)))
        .await
        .unwrap();
    assert_eq!(
        room_mode(&rules.snapshot(), room_id),
        Some(NotificationModeView::Mute)
    );

    rules.apply(plan_room_mode(room_id, None)).await.unwrap();

    assert_eq!(room_mode(&rules.snapshot(), room_id), None);
    let deleted_override = server
        .server()
        .received_requests()
        .await
        .unwrap()
        .iter()
        .any(|request| {
            request.method.as_str() == "DELETE"
                && request.url.path().contains("/override/")
                && request.url.path().contains("rapid")
        });
    assert!(deleted_override, "the mute must be removed on the server");
}

#[tokio::test]
async fn a_missing_rule_on_delete_is_not_a_failure() {
    use crate::push_rules::{PushRules, plan_room_mode};

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    Mock::given(method("DELETE"))
        .and(path_regex(r"/_matrix/client/v3/pushrules/global/.*"))
        .respond_with(ResponseTemplate::new(404).set_body_json(json!({
            "errcode": "M_NOT_FOUND", "error": "Unknown rule"
        })))
        .mount(server.server())
        .await;
    let rules = PushRules::load(&client).await;

    rules
        .apply(plan_room_mode(room_id!("!gone:example.org"), None))
        .await
        .unwrap();
}

#[tokio::test]
async fn notification_cleanup_reads_the_server_and_retries_a_partial_failure() {
    use matrix_sdk::ruma::push::ConditionalPushRule;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, _) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    get_match(
        &server,
        r"/account_data/moe\.sable\.dm_notification_default$",
    )
    .refuse(404, "M_NOT_FOUND")
    .await;
    let mut remote = Ruleset::server_default(client.user_id().unwrap());
    for id in ["moe.sable.sticker", "moe.sable.sticker_one_to_one"] {
        let mut conditions =
            vec![json!({"kind":"event_match", "key":"type", "pattern":"m.sticker"})];
        if id.ends_with("one_to_one") {
            conditions.insert(0, json!({"kind":"room_member_count", "is":"2"}));
        }
        remote.underride.insert(serde_json::from_value::<ConditionalPushRule>(json!({
            "rule_id":id, "default":false, "enabled":true, "conditions":conditions, "actions":[],
        })).unwrap());
    }
    let get = Mock::given(method("GET"))
        .and(path_regex(r"/pushrules/$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"global":remote})))
        .mount_as_scoped(server.server())
        .await;
    Mock::given(method("DELETE"))
        .and(path_regex(r"/underride/moe\.sable\.sticker$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(server.server())
        .await;
    let failure = Mock::given(method("DELETE"))
        .and(path_regex(r"/underride/moe\.sable\.sticker_one_to_one$"))
        .respond_with(
            ResponseTemplate::new(403)
                .set_body_json(json!({"errcode":"M_FORBIDDEN", "error":"temporary denial"})),
        )
        .expect(1)
        .mount_as_scoped(server.server())
        .await;
    assert!(!session.cleanup_notification_rules().await);
    drop(failure);
    drop(get);
    // The first deletion already succeeded. A new fetch must see that progress.
    remote.underride.shift_remove("moe.sable.sticker");
    let get = Mock::given(method("GET"))
        .and(path_regex(r"/pushrules/$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"global":remote})))
        .mount_as_scoped(server.server())
        .await;
    Mock::given(method("DELETE"))
        .and(path_regex(r"/underride/moe\.sable\.sticker_one_to_one$"))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(json!({"errcode":"M_NOT_FOUND", "error":"already removed"})),
        )
        .expect(1)
        .mount(server.server())
        .await;
    assert!(session.cleanup_notification_rules().await);
    drop(get);
    remote
        .underride
        .shift_remove("moe.sable.sticker_one_to_one");
    get_match(&server, r"/pushrules/$")
        .json(json!({"global":remote}))
        .await;
    let completed = std::sync::atomic::AtomicBool::new(false);
    session.retry_rule_cleanup(&completed).await;
    assert!(completed.load(std::sync::atomic::Ordering::SeqCst));
    assert!(
        server
            .server()
            .received_requests()
            .await
            .unwrap()
            .iter()
            .all(|request| request.method.as_str() != "PUT")
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn notification_cleanup_empties_the_old_dm_default() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, _) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let remote = Ruleset::server_default(client.user_id().unwrap());
    get_match(&server, r"/pushrules/$")
        .json(json!({"global":remote}))
        .await;
    let stored = Mock::given(method("GET"))
        .and(path_regex(
            r"/account_data/moe\.sable\.dm_notification_default$",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "mode":"all", "managed":{"!dm:example.org":{"mode":"all"}}
        })))
        .mount_as_scoped(server.server())
        .await;
    put_match(
        &server,
        r"/account_data/moe\.sable\.dm_notification_default$",
    )
    .and(body_json(json!({})))
    .once()
    .json(json!({}))
    .await;
    assert!(session.cleanup_notification_rules().await);
    drop(stored);
    get_match(
        &server,
        r"/account_data/moe\.sable\.dm_notification_default$",
    )
    .json(json!({}))
    .await;
    assert!(session.cleanup_notification_rules().await);
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn notification_cleanup_does_not_succeed_when_rules_cannot_be_fetched() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, _) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    get_match(&server, r"/pushrules/$")
        .once()
        .refuse(403, "M_FORBIDDEN")
        .await;
    assert!(!session.cleanup_notification_rules().await);
    let completed = std::sync::atomic::AtomicBool::new(false);
    core.lifecycle.set_current(core.lifecycle.current() + 1);
    session.retry_rule_cleanup(&completed).await;
    assert!(!completed.load(std::sync::atomic::Ordering::SeqCst));
    assert!(
        server
            .server()
            .received_requests()
            .await
            .unwrap()
            .iter()
            .all(|request| request.method.as_str() != "DELETE")
    );
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn a_bridged_dm_uses_the_group_defaults_like_the_server() {
    use std::collections::BTreeSet;

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!bridged:example.org");
    let own = client.user_id().unwrap().to_owned();
    let ghost = user_id!("@whatsapp_123:example.org");
    let bot = user_id!("@whatsappbot:example.org");
    let factory = EventFactory::new().room(room_id);
    let members = [own.as_ref(), ghost, bot];
    server
        .mock_get_members()
        .ok(members
            .iter()
            .map(|member| factory.member(*member).into_raw())
            .collect())
        .mount()
        .await;
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .add_state_bulk(members.iter().map(|member| factory.member(*member).into()))
                    .add_state_event(
                        factory
                            .member_hints(BTreeSet::from([bot.to_owned()]))
                            .sender(ghost),
                    )
                    .set_joined_members_count(3),
            );
            builder.add_global_account_data(factory.direct().add_user(ghost.to_owned(), room_id));
        })
        .await;
    let room = client.get_room(room_id).unwrap();

    assert!(!notifications::uses_direct_push_rules(
        &legacy_rules(&own),
        &room
    ));
    assert!(
        notifications::uses_direct_push_rules(&Ruleset::server_default(&own), &room),
        "an MSC4563 server has a rule for every room in m.direct"
    );
}

#[tokio::test]
async fn a_group_dm_alerts_through_the_msc4563_rule() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!groupdm:example.org");
    let own = client.user_id().unwrap().to_owned();
    let friend = user_id!("@friend:example.org");
    let other = user_id!("@other:example.org");
    let factory = EventFactory::new().room(room_id).sender(friend);
    let members = [own.as_ref(), friend, other];
    let quiet_groups = |mut rules: Ruleset| {
        rules
            .set_actions(RuleKind::Underride, ".m.rule.message", vec![])
            .unwrap();
        rules
    };
    let sync_rules = async |rules: Ruleset| {
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_global_account_data(factory.push_rules(rules));
            })
            .await;
    };
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .add_state_bulk(members.iter().map(|member| factory.member(*member).into()))
                    .set_joined_members_count(3),
            );
            builder.add_global_account_data(factory.direct().add_user(friend.to_owned(), room_id));
        })
        .await;
    let room = client.get_room(room_id).unwrap();
    let (synced, mut alerts) = tokio::sync::mpsc::unbounded_channel();
    client
        .register_notification_handler(move |notification, _, _| {
            let synced = synced.clone();
            async move {
                synced.send(notification.actions).unwrap();
            }
        })
        .await;

    sync_rules(quiet_groups(Ruleset::server_default(&own))).await;
    let raw: ruma::serde::Raw<ruma::events::AnySyncTimelineEvent> = factory
        .text_msg("hey")
        .event_id(ruma::event_id!("$hey"))
        .into_raw_sync();
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id).add_timeline_event(raw.clone()),
        )
        .await;
    let actions = alerts.try_recv().expect("the sync alerts for the message");
    assert!(notifications::notifies(&actions));
    assert!(actions.iter().any(|action| action.sound().is_some()));
    let push = room.push_context().await.unwrap().unwrap();
    assert!(notifications::notifies(&push.for_event(&raw).await));

    sync_rules(quiet_groups(legacy_rules(&own))).await;
    let push = room.push_context().await.unwrap().unwrap();
    assert!(
        !notifications::notifies(&push.for_event(&raw).await),
        "without the rule a group DM follows the other rooms"
    );
}

#[tokio::test]
async fn a_grown_direct_room_keeps_the_partner_converttodm_chose() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!chosen:example.org");
    let own = client.user_id().unwrap().to_owned();
    let partner = user_id!("@partner:example.org");
    let backup = user_id!("@backup:example.org");
    let factory = EventFactory::new().room(room_id);
    let members = [own.as_ref(), partner, backup];
    let chosen = json!({
        "type": "moe.sable.direct_partner",
        "content": { "user_id": partner },
    });
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .add_state_bulk(members.iter().map(|member| factory.member(*member).into()))
                    .add_account_data(raw(&chosen))
                    .set_joined_members_count(3),
            );
            builder.add_global_account_data(factory.direct().add_user(partner.to_owned(), room_id));
        })
        .await;
    let room = client.get_room(room_id).unwrap();

    assert!(!crate::room_view::is_one_to_one(&room));
    assert_eq!(
        crate::room_view::direct_peer_name(&room).await.as_deref(),
        Some("partner")
    );
}

#[tokio::test]
async fn a_two_member_room_not_marked_direct_uses_the_direct_defaults() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!pair:example.org");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(JoinedRoomBuilder::new(room_id).set_joined_members_count(2));
        })
        .await;
    let room = client.get_room(room_id).unwrap();
    let own = client.user_id().unwrap();

    assert!(notifications::uses_direct_push_rules(
        &legacy_rules(own),
        &room
    ));
}

#[tokio::test]
async fn a_pending_invite_does_not_make_a_room_one_to_one() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!invite:example.org");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(JoinedRoomBuilder::new(room_id).set_room_summary(
                serde_json::json!({ "m.joined_member_count": 1, "m.invited_member_count": 1 }),
            ));
        })
        .await;
    let room = client.get_room(room_id).unwrap();

    assert_eq!(room.active_members_count(), 2);
    assert!(!notifications::uses_direct_push_rules(
        &legacy_rules(client.user_id().unwrap()),
        &room
    ));
}

#[tokio::test]
async fn resetting_a_bridged_dm_to_default_does_not_create_a_room_push_rule() {
    use std::collections::BTreeSet;

    use crate::api::notifications::{
        SetDefaultModeParams, SetRoomNotificationModeParams, SettingsParams,
    };
    use crate::protocol::NotificationModeView;
    use matrix_sdk::ruma::push::{PredefinedUnderrideRuleId, RuleKind, Ruleset};

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!bridged:example.org");
    let own = client.user_id().unwrap();
    let ghost = user_id!("@whatsapp_123:example.org");
    let bot = user_id!("@whatsappbot:example.org");
    let members = [own, ghost, bot];
    let factory = EventFactory::new().room(room_id).sender(ghost);
    let mut rules = Ruleset::server_default(own);
    rules
        .set_actions(
            RuleKind::Underride,
            PredefinedUnderrideRuleId::Message.as_str(),
            vec![],
        )
        .unwrap();
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(factory.push_rules(rules.clone()));
            builder.add_joined_room(
                JoinedRoomBuilder::new(room_id)
                    .add_state_bulk(members.iter().map(|member| factory.member(*member).into()))
                    .add_state_event(factory.member_hints(BTreeSet::from([bot.to_owned()])))
                    .set_joined_members_count(3),
            );
        })
        .await;
    for verb in ["PUT", "DELETE"] {
        Mock::given(method(verb))
            .and(path_regex(r"/_matrix/client/v3/pushrules/global/.*"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .mount(server.server())
            .await;
    }
    let (core, _events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    core.run(SetRoomNotificationModeParams {
        room_id: room_id.to_owned(),
        mode: None,
    })
    .await
    .unwrap();

    let requests = server.server().received_requests().await.unwrap();
    assert!(
        !requests.iter().any(|request| {
            request.method.as_str() == "PUT"
                && request.url.path().contains("/pushrules/global/room/")
        }),
        "resetting to default must not install a room override"
    );
    let settings = core
        .run(SettingsParams {
            room_id: room_id.to_owned(),
        })
        .await
        .unwrap();
    assert!(settings.room.is_none());
    assert_eq!(settings.default, NotificationModeView::Mentions);

    core.run(SetRoomNotificationModeParams {
        room_id: room_id.to_owned(),
        mode: Some(NotificationModeView::All),
    })
    .await
    .unwrap();
    for direct in [true, false] {
        core.run(SetDefaultModeParams {
            direct,
            mode: NotificationModeView::Mentions,
        })
        .await
        .unwrap();
        let settings = core
            .run(SettingsParams {
                room_id: room_id.to_owned(),
            })
            .await
            .unwrap();
        assert_eq!(settings.room, Some(NotificationModeView::All));
    }
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn setting_many_rooms_sets_each_of_them() {
    use crate::api::notifications::SettingsParams;
    use crate::protocol::NotificationModeView;
    use matrix_sdk::ruma::push::{NewPushRule, NewSimplePushRule, Ruleset};

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let loud = room_id!("!loud:example.org");
    let quiet = room_id!("!quiet:example.org");
    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    rules
        .insert(
            NewPushRule::Room(NewSimplePushRule::new(quiet.to_owned(), vec![])),
            None,
            None,
        )
        .unwrap();
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(EventFactory::new().push_rules(rules.clone()));
            builder.add_joined_room(JoinedRoomBuilder::new(loud));
            builder.add_joined_room(JoinedRoomBuilder::new(quiet));
        })
        .await;
    for verb in ["PUT", "DELETE"] {
        Mock::given(method(verb))
            .and(path_regex(r"/_matrix/client/v3/pushrules/global/.*"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .mount(server.server())
            .await;
    }
    let (core, _events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let mute = Some(NotificationModeView::Mute);
    session
        .set_room_modes(vec![(loud.to_owned(), mute), (quiet.to_owned(), mute)])
        .await
        .unwrap();

    for room_id in [loud, quiet] {
        let settings = core
            .run(SettingsParams {
                room_id: room_id.to_owned(),
            })
            .await
            .unwrap();
        assert_eq!(settings.room, Some(NotificationModeView::Mute));
    }
    session.state().session_tasks.lock().clear();
}

#[tokio::test]
async fn push_rules_are_not_written_as_account_data() {
    use crate::api::account::SetDataParams;
    use crate::protocol::{RpcCode, RpcError};

    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, _events) = watching(&server, &client).await;

    for event_type in ["m.push_rules", "m.fully_read"] {
        let result = core
            .run(SetDataParams {
                event_type: event_type.to_owned(),
                content: serde_json::json!({}),
            })
            .await;
        assert!(
            matches!(
                result,
                Err(RpcError {
                    code: RpcCode::Unsupported,
                    ..
                })
            ),
            "{event_type}"
        );
    }
}

#[tokio::test]
async fn a_knock_alerts_like_a_join_but_an_accepted_invite_does_not() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!space:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(room_id)
                .add_state_event(factory.member(client.user_id().unwrap()))
                .add_state_event(factory.power_levels()),
        )
        .await;
    let (core, mut events) = watching(&server, &client).await;
    let session = core.signed_in().unwrap();
    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    rules
        .set_actions(
            RuleKind::Override,
            PredefinedOverrideRuleId::MemberEvent.as_str(),
            vec![
                Action::Notify,
                Action::SetTweak(Tweak::Sound("default".into())),
            ],
        )
        .unwrap();

    let own = client.user_id().unwrap().as_str();
    let member = |event_id: &str, user: &str, membership: &str| {
        let sender = if membership == "invite" {
            "@alice:example.org"
        } else {
            user
        };
        json!({
            "type": "m.room.member", "event_id": event_id, "room_id": room_id,
            "sender": sender, "state_key": user,
            "origin_server_ts": MilliSecondsSinceUnixEpoch::now(),
            "content": { "membership": membership }
        })
    };
    for (event_id, user, membership) in [
        ("$invite", own, "invite"),
        ("$join", "@bob:example.org", "join"),
        ("$knock", "@carol:example.org", "knock"),
    ] {
        get_match(
            &server,
            format!(r"/context/.*{}$", event_id.trim_start_matches('$')),
        )
        .json(json!({
            "event": member(event_id, user, membership), "events_before": [],
            "events_after": [], "state": [], "start": "s", "end": "e"
        }))
        .await;
        let event = member(event_id, user, membership);
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_global_account_data(factory.push_rules(rules.clone()));
                builder.add_joined_room(
                    JoinedRoomBuilder::new(room_id).add_timeline_event(
                        ruma::serde::Raw::new(&event)
                            .unwrap()
                            .cast_unchecked::<ruma::events::AnySyncTimelineEvent>(),
                    ),
                );
            })
            .await;
        if membership == "invite" {
            continue;
        }
        let view = next_notification(&mut events).await;
        assert_eq!(
            view.event_id.map(|id| id.to_string()).as_deref(),
            Some(event_id)
        );
    }
    let (entries, _) = session
        .inbox_notifications(InboxFilter::All, true, 30, InboxScope::default())
        .await
        .unwrap();
    assert!(entries.iter().all(|entry| entry.event_id != "$invite"));
    assert_eq!(entries.len(), 2);
    session.state().session_tasks.lock().clear();
}
