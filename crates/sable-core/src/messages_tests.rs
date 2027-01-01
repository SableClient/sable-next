use std::io::Read;
use std::sync::atomic::Ordering;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use matrix_sdk::deserialized_responses::{
    TimelineEvent, UnableToDecryptInfo, UnableToDecryptReason,
};
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk_test::{JoinedRoomBuilder, LeftRoomBuilder, User, event_factory::EventFactory};
use parking_lot::Mutex;
use rstest::rstest;
use ruma::events::receipt::{ReceiptThread, ReceiptType};
use ruma::events::relation::Reply;
use ruma::events::room::message::{Relation, RoomMessageEventContent};
use ruma::{EventId, OwnedEventId, OwnedRoomId, RoomId, event_id, room_id, server_name, user_id};
use serde_json::{Value, json};
use wiremock::matchers::{body_partial_json, method, path, query_param};
use wiremock::{Mock, Request, ResponseTemplate};

use super::{BUNDLED_LINK_PREVIEWS, FORWARDED, LEGACY_BUNDLED_LINK_PREVIEWS};
use crate::Core;
use crate::api::messages::{EditParams, SendParams};
use crate::api::timeline::{MarkReadParams, PaginateOk, PaginateParams, UnreadDiagnosticsParams};
use crate::outgoing::OutgoingReply;
use crate::protocol::{
    PaginationDirection, PerMessageProfileView, SubscriptionId, TimelineItemContentView,
};
use crate::test_support::{
    core_for, get, joined_client, message, post, post_match, put, put_match, queued, raw,
    replacement, requests, sent, serve_message, session_for,
};

const ALICE: &str = "@alice:example.org";
const MALLORY: &str = "@mallory:example.org";

#[test]
fn an_undecryptable_version_is_left_out_of_the_edit_history() {
    let raw = serde_json::from_value(json!({
        "type": "m.room.encrypted",
        "event_id": "$utd",
        "sender": "@alice:example.org",
        "origin_server_ts": 1,
        "content": { "algorithm": "m.megolm.v1.aes-sha2", "ciphertext": "x" },
    }))
    .unwrap();
    let utd = TimelineEvent::from_utd(
        raw,
        UnableToDecryptInfo {
            session_id: None,
            reason: UnableToDecryptReason::Unknown,
        },
    );
    assert!(super::edit_version(&utd, false).is_none());
}

#[test]
fn a_caption_edit_keeps_the_spoiler_and_its_reason() {
    let content = json!({
        "body": "photo.png",
        "page.codeberg.everypizza.msc4193.spoiler": true,
        "page.codeberg.everypizza.msc4193.spoiler.reason": "plot",
    });

    let kept = super::spoiler_keys(&content);

    assert_eq!(kept.len(), 2);
    assert_eq!(
        kept["page.codeberg.everypizza.msc4193.spoiler.reason"],
        "plot"
    );
    assert!(super::spoiler_keys(&json!({"body": "x"})).is_empty());
}

fn object(value: Value) -> serde_json::Map<String, Value> {
    let Value::Object(map) = value else {
        panic!("expected an object")
    };
    map
}

#[test]
fn forwarding_writes_msc4553_with_the_original_content() {
    let source = object(json!({
        "msgtype": "m.text",
        "body": "> <@bob:x> quoted\n\nanswer",
        "format": "org.matrix.custom.html",
        "formatted_body": "<mx-reply><blockquote>quoted</blockquote></mx-reply>answer",
        "m.relates_to": { "m.in_reply_to": { "event_id": "$parent" } },
        "m.mentions": { "user_ids": ["@bob:x"] },
        "page.codeberg.everypizza.msc4193.spoiler": true,
    }));
    let origin = object(
        json!({ "origin_server_ts": 7, "room_id": "!r:x", "event_id": "$e", "sender": "@alice:x" }),
    );

    let route = super::Route::new([server_name!("a.example").to_owned()]);
    let content = Value::Object(super::forward_content(source, origin, route.as_ref(), None));

    assert_eq!(
        content["org.matrix.msc4553.forwarded"],
        json!({
            "origin_server_ts": 7, "room_id": "!r:x", "event_id": "$e", "sender": "@alice:x",
            "content": {
                "msgtype": "m.text",
                "body": "answer",
                "format": "org.matrix.custom.html",
                "formatted_body": "answer",
                "m.relates_to": { "m.in_reply_to": { "event_id": "$parent" } },
                "m.mentions": { "user_ids": ["@bob:x"] },
                "page.codeberg.everypizza.msc4193.spoiler": true,
            }
        })
    );
    assert_eq!(
        content["body"],
        "Forwarded from @alice:x - view original message: https://matrix.to/#/!r%3Ax/%24e?via=a.example\nanswer"
    );
    assert_eq!(
        content["formatted_body"],
        "<strong>Forwarded from <a href=\"https://matrix.to/#/%40alice%3Ax\">@alice:x</a> - <a href=\"https://matrix.to/#/!r%3Ax/%24e?via=a.example\">view original message</a></strong><br><blockquote>answer</blockquote>"
    );
    assert_eq!(content["format"], "org.matrix.custom.html");
    assert_eq!(content["m.mentions"], json!({}));
    assert_eq!(content["page.codeberg.everypizza.msc4193.spoiler"], true);
    assert!(content.get("m.relates_to").is_none());
    assert!(content.get("com.famedly.app.forwarded").is_none());
    assert_eq!(
        content["moe.sable.message.forward"],
        json!({
            "v": 1,
            "is_forwarded": true,
            "original_timestamp": 7,
            "original_room_id": "!r:x",
            "original_event_id": "$e",
            "original_event_private": false,
        })
    );
}

#[rstest]
fn forwarding_keeps_the_original_profile_inside_the_forwarded_content(
    #[values("com.beeper.per_message_profile", "m.per_message_profile")] key: &str,
    #[values("m.room.message", "m.sticker")] event_type: &str,
) {
    let mut source = if event_type == "m.sticker" {
        json!({ "body": "seal", "url": "mxc://example.org/seal", "info": {} })
    } else {
        json!({ "msgtype": "m.text", "body": "hello" })
    };
    source[key] = json!({ "displayname": "Alice", "avatar_url": "mxc://example.org/alice" });
    let forward = |content: &Value, origin: Value| {
        Value::Object(super::forward_content_for_event(
            object(content.clone()),
            object(origin),
            event_type,
            None,
            None,
        ))
    };

    let content = forward(&source, json!({}));
    assert!(crate::view::per_message_profile(Some(&content)).is_none());
    assert_eq!(content[FORWARDED]["content"], source);

    let forwarded_again = forward(&content, json!({ "sender": "@bob:example.org" }));
    assert!(crate::view::per_message_profile(Some(&forwarded_again)).is_none());
    assert_eq!(forwarded_again[FORWARDED], content[FORWARDED]);
}

#[test]
fn forwarding_from_a_private_room_omits_the_ids_in_both_objects() {
    let source = object(json!({ "msgtype": "m.text", "body": "hi" }));
    let origin = object(json!({ "origin_server_ts": 7 }));

    let content = Value::Object(super::forward_content(source, origin, None, None));

    assert_eq!(content["body"], "Forwarded message\nhi");
    assert_eq!(
        content["moe.sable.message.forward"],
        json!({
            "v": 1,
            "is_forwarded": true,
            "original_timestamp": 7,
            "original_event_private": true,
        })
    );
    assert_eq!(
        content["org.matrix.msc4553.forwarded"]["origin_server_ts"],
        7
    );
    assert!(
        content["org.matrix.msc4553.forwarded"]
            .get("room_id")
            .is_none()
    );
}

#[test]
fn the_original_permalink_carries_the_routing_servers() {
    let route = super::Route::new([
        server_name!("a.example").to_owned(),
        server_name!("b.example").to_owned(),
    ]);
    let origin = object(json!({ "room_id": "!r:x", "event_id": "$e" }));

    let content = super::forward_content(
        object(json!({ "msgtype": "m.text", "body": "hi" })),
        origin,
        route.as_ref(),
        None,
    );

    assert_eq!(
        content["body"],
        "Forwarded message - view original message: https://matrix.to/#/!r%3Ax/%24e?via=a.example&via=b.example\nhi"
    );
}

#[test]
fn forwarding_a_forward_keeps_the_original_attribution() {
    let forwarded = json!({
        "sender": "@alice:x",
        "origin_server_ts": 1,
        "room_name": "Origin",
        "room_avatar_url": "mxc://x/origin",
        "content": {
            "msgtype": "m.text",
            "body": "original",
            "m.relates_to": { "m.in_reply_to": { "event_id": "$parent" } },
            "m.mentions": { "user_ids": ["@carol:x"] }
        }
    });
    let source = object(json!({
        "msgtype": "m.text",
        "body": "fallback",
        "m.mentions": {},
        "org.matrix.msc4553.forwarded": forwarded,
    }));
    let origin = object(json!({ "origin_server_ts": 9, "sender": "@bob:x" }));

    let content = Value::Object(super::forward_content(source, origin, None, None));

    assert_eq!(content["org.matrix.msc4553.forwarded"], forwarded);
    assert_eq!(content["body"], "Forwarded from @alice:x\noriginal");
    assert_eq!(content["m.mentions"], json!({}));
    assert!(content.get("m.relates_to").is_none());
}

#[test]
fn forwarding_a_legacy_forward_keeps_its_origin_and_fills_the_content() {
    let source = object(json!({
        "msgtype": "m.text",
        "body": "hello",
        "com.famedly.app.forwarded": { "origin_server_ts": 1, "room_id": null, "event_id": "$e" },
        "moe.sable.message.forward": { "original_timestamp": 1, "original_event_private": true },
    }));
    let origin = object(json!({ "origin_server_ts": 9 }));

    let content = Value::Object(super::forward_content(source, origin, None, None));

    assert_eq!(
        content["org.matrix.msc4553.forwarded"],
        json!({
            "origin_server_ts": 1,
            "event_id": "$e",
            "content": { "msgtype": "m.text", "body": "hello" }
        })
    );
    assert!(content.get("com.famedly.app.forwarded").is_none());
    assert_eq!(
        content["moe.sable.message.forward"],
        json!({
            "v": 1,
            "is_forwarded": true,
            "original_timestamp": 1,
            "original_event_id": "$e",
            "original_event_private": true,
        })
    );
}

#[test]
fn reprofiling_a_gallery_replaces_its_profile_without_a_name_prefix() {
    let gallery = json!({
        "type": "m.room.message",
        "content": { "msgtype": "dev.mscxxxx.gallery", "body": "trip", "itemtypes": [] },
    });
    let persona = PerMessageProfileView {
        id: Some("p".to_owned()),
        display_name: Some("Kris".to_owned()),
        avatar_url: None,
        pronouns: Vec::new(),
        color_on_light: None,
        color_on_dark: None,
        has_fallback: true,
        biography: None,
        banner_url: None,
        is_animal: None,
        has_animal: None,
        animal_need: None,
    };
    let edit = super::reprofiled_edit(event_id!("$event"), &gallery, Some(&persona)).unwrap();

    let new_content = &edit["m.new_content"];
    assert_eq!(new_content["body"], "trip");
    assert!(new_content.get("formatted_body").is_none());
    assert_eq!(
        new_content[crate::personas::PER_MESSAGE_PROFILE]["displayname"],
        "Kris"
    );
    assert_eq!(
        edit["m.relates_to"],
        json!({ "rel_type": "m.replace", "event_id": "$event" })
    );

    let cleared = super::reprofiled_edit(
        event_id!("$event"),
        &json!({ "type": "m.room.message", "content": edit }),
        None,
    )
    .unwrap();
    assert!(
        cleared["m.new_content"]
            .get(crate::personas::PER_MESSAGE_PROFILE)
            .is_none()
    );
}

#[test]
fn removing_previews_edits_the_latest_version_with_an_empty_list() {
    let original = json!({
        "type": "m.room.message",
        "content": {
            "msgtype": "m.text",
            "body": "see https://example.org",
            "m.relates_to": { "m.in_reply_to": { "event_id": "$parent" } },
            "com.beeper.linkpreviews": [{ "matched_url": "https://example.org" }],
            "com.beeper.per_message_profile": { "id": "p" },
        },
    });
    let edit = super::previews_removed_edit(event_id!("$event"), &original).unwrap();

    assert_eq!(edit["body"], "* see https://example.org");
    assert_eq!(edit["m.mentions"], json!({}));
    assert_eq!(
        edit["m.relates_to"],
        json!({ "rel_type": "m.replace", "event_id": "$event" })
    );
    let new_content = &edit["m.new_content"];
    assert_eq!(new_content["body"], "see https://example.org");
    assert_eq!(new_content["com.beeper.linkpreviews"], json!([]));
    assert_eq!(
        new_content["com.beeper.per_message_profile"],
        json!({ "id": "p" })
    );
    assert!(new_content.get("m.relates_to").is_none());

    let edited = json!({
        "type": "m.room.message",
        "content": {
            "body": "* fixed https://example.org",
            "m.new_content": { "msgtype": "m.text", "body": "fixed https://example.org" },
            "m.relates_to": { "rel_type": "m.replace", "event_id": "$event" },
        },
    });
    let edit = super::previews_removed_edit(event_id!("$event"), &edited).unwrap();
    assert_eq!(edit["m.new_content"]["body"], "fixed https://example.org");

    let sticker = json!({ "type": "m.sticker", "content": { "body": "hi" } });
    assert!(super::previews_removed_edit(event_id!("$event"), &sticker).is_none());
}

async fn edited(
    server: &MatrixMockServer,
    client: matrix_sdk::Client,
    room: &RoomId,
    mut edit: Value,
) -> Value {
    server
        .mock_room_send()
        .ok(event_id!("$edited"))
        .expect(1)
        .mount()
        .await;
    edit["room_id"] = json!(room);
    let params: EditParams = serde_json::from_value(edit).unwrap();
    let core = core_for(server, client).await;
    core.run(params).await.unwrap();
    sent(server, &format!("/rooms/{room}/send/m.room.message/")).await
}

static SOURCE: LazyLock<OwnedRoomId> = LazyLock::new(|| room_id!("!source:example.org").to_owned());
static TARGET: LazyLock<OwnedRoomId> = LazyLock::new(|| room_id!("!target:example.org").to_owned());

async fn forwarded(
    server: &MatrixMockServer,
    client: matrix_sdk::Client,
    event: &EventId,
    persona: Option<&PerMessageProfileView>,
    include_metadata: bool,
) -> Value {
    server
        .mock_room_send()
        .ok(event_id!("$forward"))
        .expect(1)
        .mount()
        .await;
    let session = session_for(server, client).await;
    session
        .forward_message(
            &SOURCE,
            &event.to_owned(),
            &TARGET,
            persona,
            include_metadata,
        )
        .await
        .unwrap();
    sent(server, &format!("/rooms/{}/send/m.room.message/", *TARGET)).await
}

fn text(body: &str) -> Value {
    json!({ "msgtype": "m.text", "body": body })
}

#[rstest]
#[case::silent(false, false)]
#[case::pinging(true, false)]
#[case::pinging_then_edited(true, true)]
#[tokio::test]
async fn editing_replies_preserves_mentions_without_repinging(
    #[values(false, true)] media_caption: bool,
    #[values(false, true)] threaded: bool,
    #[case] ping: bool,
    #[case] already_edited: bool,
) {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!reply-edits:example.org");
    let client = joined_client(&server, &[room]).await;
    let sender = client.user_id().unwrap().to_string();
    let bob = "@bob:example.org";
    let carol = "@carol:example.org";
    let mut content = if media_caption {
        json!({"msgtype": "m.image", "body": "before", "filename": "photo.png", "url": "mxc://example.org/photo"})
    } else {
        text("before")
    };
    content["m.relates_to"] = json!({"m.in_reply_to": {"event_id": "$target"}});
    if threaded {
        content["m.relates_to"]["rel_type"] = json!("m.thread");
        content["m.relates_to"]["event_id"] = json!("$root");
    }
    let mut latest = content.clone();
    latest["m.mentions"] = json!({"user_ids": [carol]});
    content["m.mentions"] = json!({"user_ids": if ping { vec![bob, carol] } else { vec![carol] }});
    let edits = if already_edited {
        vec![replacement(
            "$previous-edit",
            &sender,
            2,
            "$original",
            latest,
        )]
    } else {
        Vec::new()
    };
    let original = message("$original", &sender, 1, content);
    serve_message(&server, room, original, &edits).await;
    serve_message(
        &server,
        room,
        message("$target", bob, 1, text("target")),
        &[],
    )
    .await;

    let sent = edited(
        &server,
        client,
        room,
        json!({
            "event_id": "$original", "body": "after", "media_caption": media_caption,
            "thread_root": threaded.then_some("$root"),
        }),
    )
    .await;

    assert_eq!(sent["m.new_content"]["body"], "after");
    assert_eq!(
        sent["m.new_content"]["m.mentions"],
        if ping && !already_edited {
            json!({"user_ids": [bob]})
        } else {
            json!({})
        }
    );
    assert_eq!(sent["m.mentions"], json!({}));
}

#[tokio::test]
async fn a_caption_edit_keeps_the_alt_text() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!alt-edits:example.org");
    let client = joined_client(&server, &[room]).await;
    let sender = client.user_id().unwrap().to_string();
    let annotations =
        json!({"mxc://example.org/photo": {"m.alt": {"m.text": [{"body": "A cat"}]}}});
    let content = json!({
        "msgtype": "m.image", "body": "before", "filename": "photo.png",
        "url": "mxc://example.org/photo", "m.media_annotations": annotations,
    });
    serve_message(&server, room, message("$photo", &sender, 1, content), &[]).await;

    let edit = json!({"event_id": "$photo", "body": "after", "media_caption": true});
    let sent = edited(&server, client, room, edit).await;

    assert_eq!(sent["m.new_content"]["body"], "after");
    assert_eq!(sent["m.new_content"]["m.media_annotations"], annotations);
}

#[rstest]
#[tokio::test]
async fn text_edits_preserve_removed_previews_from_the_latest_version(
    #[values(BUNDLED_LINK_PREVIEWS, LEGACY_BUNDLED_LINK_PREVIEWS)] field: &str,
    #[values(false, true)] removed_after_send: bool,
) {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!previews:example.org");
    let client = joined_client(&server, &[room]).await;
    let sender = client.user_id().unwrap().to_string();
    let mut without_previews = text("https://example.org");
    without_previews[field] = json!([]);
    let mut content = without_previews.clone();
    let mut edits = Vec::new();
    if removed_after_send {
        content[field] = json!([{"matched_url": "https://example.org"}]);
        edits.push(replacement(
            "$removed",
            &sender,
            2,
            "$original",
            without_previews,
        ));
    }
    let original = message("$original", &sender, 1, content);
    serve_message(&server, room, original, &edits).await;

    let edit = json!({"event_id": "$original", "body": "https://example.org extra text"});
    let sent = edited(&server, client, room, edit).await;

    assert_eq!(sent["m.new_content"][field], json!([]));
    assert_eq!(
        sent["m.new_content"]["body"],
        "https://example.org extra text"
    );
}

async fn serve_pins(
    server: &MatrixMockServer,
    room: &RoomId,
    pinned: &[&str],
    writes: u64,
) -> Arc<Mutex<Value>> {
    let endpoint = format!("/_matrix/client/v3/rooms/{room}/state/m.room.pinned_events/");
    let pins = Arc::new(Mutex::new(json!({ "pinned": pinned })));
    let read = pins.clone();
    get(server, endpoint.clone())
        .with(move |_: &Request| ResponseTemplate::new(200).set_body_json(read.lock().clone()))
        .await;
    let write = pins.clone();
    put(server, endpoint)
        .times(writes)
        .with(move |request: &Request| {
            *write.lock() = request.body_json().unwrap();
            ResponseTemplate::new(200).set_body_json(json!({"event_id": "$pins"}))
        })
        .await;
    pins
}

#[tokio::test]
async fn pin_and_unpin_load_existing_server_state() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!pins:example.org").to_owned();
    let client = joined_client(&server, &[&room]).await;
    let pins = serve_pins(&server, &room, &["$old"], 2).await;
    let session = session_for(&server, client).await;
    let new = event_id!("$new");

    let result = session
        .set_pinned(&room, new.to_owned(), true)
        .await
        .unwrap();
    assert_eq!(result, [event_id!("$old"), new]);
    assert_eq!(*pins.lock(), json!({"pinned": ["$old", "$new"]}));

    let result = session
        .set_pinned(&room, new.to_owned(), false)
        .await
        .unwrap();
    assert_eq!(result, [event_id!("$old")]);
    assert_eq!(*pins.lock(), json!({"pinned": ["$old"]}));
}

#[rstest]
#[case::first_forward(None, "localhost")]
#[case::from_a_known_room(Some("!known"), "origin.example")]
#[case::from_this_room(Some("!source"), "origin.example")]
#[case::from_an_unknown_room(Some("!unknown"), "origin.example")]
#[tokio::test]
async fn forwarded_links_never_reveal_the_rooms_we_are_in(
    #[case] prior_room: Option<&str>,
    #[case] via: &str,
) {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, &[]).await;
    let source = room_id!("!source").to_owned();
    let state = |kind: &str, key: &str, sender: &str, content: Value| {
        raw(&json!({
            "type": kind, "state_key": key, "event_id": format!("${kind}{key}"),
            "sender": sender, "origin_server_ts": 1, "content": content,
        }))
    };
    let member = |user: &str| state("m.room.member", user, user, json!({"membership": "join"}));
    let mut joined = JoinedRoomBuilder::new(&source).add_state_event(state(
        "m.room.join_rules",
        "",
        "@example:localhost",
        json!({"join_rule": "public"}),
    ));
    if prior_room.is_some() {
        joined = joined.add_state_event(member("@carol:source.example"));
    }
    server.sync_room(&client, joined).await;
    let known = JoinedRoomBuilder::new(room_id!("!known"));
    server
        .sync_room(
            &client,
            known.add_state_event(member("@dave:secret.example")),
        )
        .await;
    let mut content = text("hi");
    if let Some(room) = prior_room {
        content[FORWARDED] = json!({
            "room_id": room, "event_id": "$original", "sender": "@alice:origin.example",
            "content": text("hi"),
        });
    }
    let event = message("$message", "@bob:source.example", 2, content);
    serve_message(&server, &source, event, &[]).await;
    server.mock_room_send().ok(event_id!("$sent")).mount().await;

    let session = session_for(&server, client).await;
    session
        .forward_message(
            &source,
            &event_id!("$message").to_owned(),
            &source,
            None,
            true,
        )
        .await
        .unwrap();

    let body =
        sent(&server, &format!("/rooms/{source}/send/m.room.message/")).await["body"].to_string();
    assert!(body.contains(&format!("?via={via}\\n")), "{body}");
}

#[tokio::test]
async fn pinning_keeps_server_pins_the_local_cache_has_not_seen() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = room_id!("!stale:example.org").to_owned();
    let stale = raw(&json!({
        "type": "m.room.pinned_events", "state_key": "", "event_id": "$state",
        "sender": ALICE, "origin_server_ts": 1, "content": {"pinned": ["$a"]}
    }));
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room).add_state_event(stale),
        )
        .await;
    let pins = serve_pins(&server, &room, &["$a", "$b", "$c"], 1).await;

    session_for(&server, client)
        .await
        .set_pinned(&room, event_id!("$d").to_owned(), true)
        .await
        .unwrap();

    assert_eq!(*pins.lock(), json!({"pinned": ["$a", "$b", "$c", "$d"]}));
}

#[tokio::test]
async fn a_malformed_pin_does_not_hide_the_valid_ones() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!bad-pin:example.org").to_owned();
    let client = joined_client(&server, &[&room]).await;
    serve_pins(
        &server,
        &room,
        &["$a", "!not-an-event:example.org", "$a", "$b"],
        0,
    )
    .await;

    let session = session_for(&server, client).await;

    assert_eq!(
        session.pinned_events(&room).await.unwrap(),
        [event_id!("$a"), event_id!("$b")]
    );
}

#[tokio::test]
async fn forwarding_uses_latest_valid_edit_even_when_relations_are_unordered() {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, &[&SOURCE, &TARGET]).await;
    serve_message(
        &server,
        &SOURCE,
        message("$original", ALICE, 1, text("original")),
        &[
            replacement("$new", ALICE, 3, "$original", text("latest")),
            replacement("$old", ALICE, 2, "$original", text("older")),
            replacement("$forged", MALLORY, 4, "$original", text("forged")),
        ],
    )
    .await;

    let sent = forwarded(&server, client, event_id!("$original"), None, true).await;

    assert_eq!(sent["moe.sable.message.forward"]["is_forwarded"], true);
    assert_eq!(sent[FORWARDED]["content"], text("latest"));
}

#[tokio::test]
async fn forwarding_uses_the_forwarders_selected_profile() {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, &[&SOURCE, &TARGET]).await;
    let original = json!({
        "msgtype": "m.text", "body": "original",
        "com.beeper.per_message_profile": { "displayname": "Alice" },
        "m.per_message_profile": { "displayname": "Alice" }
    });
    let event = message("$original", ALICE, 1, original.clone());
    serve_message(&server, &SOURCE, event, &[]).await;
    let persona =
        serde_json::from_value(json!({ "display_name": "Bob", "has_fallback": true })).unwrap();

    let sent = forwarded(
        &server,
        client,
        event_id!("$original"),
        Some(&persona),
        true,
    )
    .await;

    assert_eq!(
        sent["com.beeper.per_message_profile"],
        json!({ "displayname": "Bob" })
    );
    assert!(sent.get("m.per_message_profile").is_none());
    assert_eq!(sent[FORWARDED]["content"], original);
}

#[tokio::test]
async fn forwarding_without_metadata_keeps_only_required_content() {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, &[&SOURCE, &TARGET]).await;
    let event = message("$original", ALICE, 1, text("original"));
    serve_message(&server, &SOURCE, event, &[]).await;

    let sent = forwarded(&server, client, event_id!("$original"), None, false).await;

    assert_eq!(sent[FORWARDED], json!({ "content": text("original") }));
    assert_eq!(
        sent["moe.sable.message.forward"],
        json!({ "v": 1, "is_forwarded": true, "original_event_private": true })
    );
    assert_eq!(sent["body"], "Forwarded message\noriginal");
}

#[tokio::test]
async fn an_edit_of_a_forward_is_ignored_when_forwarding_it() {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, &[&SOURCE, &TARGET]).await;
    let original = json!({ "origin_server_ts": 1, "content": text("original") });
    let mut content = text("fallback");
    content[FORWARDED] = original.clone();
    serve_message(
        &server,
        &SOURCE,
        message("$forward", ALICE, 2, content),
        &[replacement("$edit", ALICE, 3, "$forward", text("edited"))],
    )
    .await;

    let sent = forwarded(&server, client, event_id!("$forward"), None, false).await;

    assert_eq!(sent[FORWARDED], original);
}

#[tokio::test]
async fn edit_history_lists_the_original_then_valid_edits_by_time() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!history:example.org");
    let client = joined_client(&server, &[room]).await;
    let edit = |id: &str, sender: &str, ts: u64, body: &str| {
        let content = json!({
            "msgtype": "m.text", "body": body,
            "format": "org.matrix.custom.html", "formatted_body": format!("<b>{body}</b>"),
        });
        replacement(id, sender, ts, "$original", content)
    };
    serve_message(
        &server,
        room,
        message("$original", ALICE, 1, text("first")),
        &[
            edit("$third", ALICE, 3, "third"),
            edit("$second", ALICE, 2, "second"),
            edit("$forged", MALLORY, 4, "forged"),
        ],
    )
    .await;

    let versions = session_for(&server, client)
        .await
        .edit_history(&room.to_owned(), &event_id!("$original").to_owned())
        .await
        .unwrap();

    let summary: Vec<_> = versions
        .iter()
        .map(|version| {
            (
                version.event_id.as_str(),
                version.timestamp,
                version.body.as_str(),
            )
        })
        .collect();
    assert_eq!(
        summary,
        [
            ("$original", 1, "first"),
            ("$second", 2, "second"),
            ("$third", 3, "third")
        ]
    );
    assert_eq!(versions[2].html, "<b>third</b>");
}

#[tokio::test]
async fn redacting_edits_redacts_each_valid_edit() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!redact:example.org");
    let client = joined_client(&server, &[room]).await;
    serve_message(
        &server,
        room,
        message("$original", ALICE, 1, text("first")),
        &[
            replacement("$one", ALICE, 2, "$original", text("edited")),
            replacement("$two", ALICE, 2, "$original", text("edited")),
            replacement("$forged", MALLORY, 2, "$original", text("edited")),
        ],
    )
    .await;
    for edit_id in ["$one", "$two"] {
        put_match(
            &server,
            format!(r"/_matrix/client/v3/rooms/{room}/redact/\{edit_id}/.*"),
        )
        .once()
        .json(json!({"event_id": "$redaction"}))
        .await;
    }

    let session = session_for(&server, client).await;
    session
        .redact_edits(&room.to_owned(), &event_id!("$original").to_owned(), None)
        .await
        .unwrap();

    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let requests = requests(&server).await;
            if requests
                .iter()
                .filter(|request| request.url.path().contains("/redact/"))
                .count()
                == 2
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn only_ones_own_message_loses_its_previews_or_changes_persona() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!source:example.org").to_owned();
    let client = joined_client(&server, &[&room_id]).await;
    client.send_queue().set_enabled(false).await;
    let me = client.user_id().unwrap().to_owned();
    let room = client.get_room(&room_id).unwrap();
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .add_timeline_event(raw(&message("$own", me.as_str(), 1, text("mine"))))
                .add_timeline_event(raw(&message("$theirs", ALICE, 2, text("theirs")))),
        )
        .await;
    let session = session_for(&server, client).await;
    let (own, theirs) = (
        event_id!("$own").to_owned(),
        event_id!("$theirs").to_owned(),
    );

    session
        .remove_link_previews(&room_id, &theirs, None)
        .await
        .unwrap_err();
    session
        .reprofile_message(&room_id, &theirs, None, None)
        .await
        .unwrap_err();
    assert_eq!(queued(&room).await, Vec::<Value>::new());

    session
        .remove_link_previews(&room_id, &own, None)
        .await
        .unwrap();
    session
        .reprofile_message(&room_id, &own, None, None)
        .await
        .unwrap();
    let sent = queued(&room).await;
    assert_eq!(sent.len(), 2);
    for edit in &sent {
        assert_eq!(edit["m.relates_to"]["event_id"], "$own");
        assert_eq!(edit["m.new_content"]["body"], "mine");
    }
    assert_eq!(sent[0]["m.new_content"][BUNDLED_LINK_PREVIEWS], json!([]));
}

async fn expect_redactions(server: &MatrixMockServer, room: &RoomId, event_ids: &[&str]) {
    for event_id in event_ids {
        put_match(
            server,
            format!(r"/_matrix/client/v3/rooms/{room}/redact/\{event_id}/.*"),
        )
        .once()
        .json(json!({"event_id": "$redaction"}))
        .await;
    }
}

#[rstest]
#[case::every_kind(&[], false, &["$recent", "$cutoff", "$reaction", "$name"])]
#[case::messages_only(&[], true, &["$recent", "$cutoff", "$reaction"])]
#[case::one_type(&["m.reaction"], false, &["$reaction"])]
#[tokio::test]
async fn bulk_redaction_stays_within_the_chosen_sender_time_and_types(
    #[case] event_types: &[&str],
    #[case] messages_only: bool,
    #[case] redacted: &[&str],
) {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!redact:example.org");
    let client = joined_client(&server, &[room]).await;
    let mut gone = message("$gone", MALLORY, 11, json!({}));
    gone["unsigned"] = json!({"redacted_because": {}});
    let mut reaction = message("$reaction", MALLORY, 12, json!({}));
    reaction["type"] = json!("m.reaction");
    let mut name = message("$name", MALLORY, 12, json!({}));
    name["type"] = json!("m.room.name");
    name["state_key"] = json!("");
    let pages = [
        json!({"start": "a", "end": "b", "chunk": [
            message("$recent", MALLORY, 13, text("spam")),
            message("$innocent", ALICE, 13, text("hello")),
            reaction, name, gone,
        ]}),
        json!({"start": "b", "end": "c", "chunk": [
            message("$cutoff", MALLORY, 10, text("spam")),
            message("$older", MALLORY, 9, text("before")),
        ]}),
        json!({"start": "c", "end": "d", "chunk": [
            message("$oldest", MALLORY, 8, text("before")),
        ]}),
    ];
    let endpoint = format!("/_matrix/client/v3/rooms/{room}/messages");
    for (token, page) in ["b", "c"].into_iter().zip(&pages[1..]) {
        get(&server, endpoint.clone())
            .and(query_param("from", token))
            .once()
            .json(page.clone())
            .await;
    }
    get(&server, endpoint).once().json(pages[0].clone()).await;
    expect_redactions(&server, room, redacted).await;

    let count = session_for(&server, client)
        .await
        .bulk_redact(
            &room.to_owned(),
            &[MALLORY.to_owned()],
            10,
            &event_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>(),
            messages_only,
            None,
        )
        .await
        .unwrap();

    assert_eq!(usize::try_from(count).unwrap(), redacted.len());
}

#[tokio::test]
async fn deleting_a_thread_redacts_its_root_and_every_reply_once() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!redact:example.org");
    let client = joined_client(&server, &[room]).await;
    let mut gone = message("$gone", ALICE, 3, json!({}));
    gone["unsigned"] = json!({"redacted_because": {}});
    let endpoint = format!("/_matrix/client/v1/rooms/{room}/relations/$root/m.thread");
    get(&server, endpoint.clone())
        .and(query_param("from", "more"))
        .once()
        .json(json!({"chunk": [message("$first", ALICE, 2, text("one"))]}))
        .await;
    get(&server, endpoint)
        .once()
        .json(json!({"next_batch": "more", "chunk": [
            message("$second", MALLORY, 4, text("two")),
            gone,
            message("$first", ALICE, 2, text("one")),
        ]}))
        .await;
    expect_redactions(&server, room, &["$root", "$second", "$first"]).await;

    session_for(&server, client)
        .await
        .delete_thread(&room.to_owned(), &event_id!("$root").to_owned(), None)
        .await
        .unwrap();
}

#[tokio::test]
async fn reports_reach_the_server_with_their_reason() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!source:example.org");
    let client = joined_client(&server, &[room]).await;
    let session = session_for(&server, client).await;
    for endpoint in [
        format!(r"/rooms/{room}/report/\$spam$"),
        format!("/rooms/{room}/report$"),
        format!("/users/{MALLORY}/report$"),
    ] {
        post_match(&server, endpoint)
            .and(body_partial_json(json!({"reason": "spam"})))
            .once()
            .json(json!({}))
            .await;
    }

    session
        .report_message(
            &room.to_owned(),
            event_id!("$spam").to_owned(),
            Some("spam".to_owned()),
        )
        .await
        .unwrap();
    session
        .report_room(serde_json::from_value(json!({"room_id": room, "reason": "spam"})).unwrap())
        .await
        .unwrap();
    session
        .report_user(serde_json::from_value(json!({"user_id": MALLORY, "reason": "spam"})).unwrap())
        .await
        .unwrap();
}

#[tokio::test]
async fn a_room_without_pins_is_asked_about_them_once() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!pins:example.org").to_owned();
    let client = joined_client(&server, &[&room]).await;
    get(
        &server,
        format!("/_matrix/client/v3/rooms/{room}/state/m.room.pinned_events/"),
    )
    .once()
    .refuse(404, "M_NOT_FOUND")
    .await;
    let session = session_for(&server, client).await;

    for _ in 0..2 {
        assert_eq!(
            session.pinned_events(&room).await.unwrap(),
            Vec::<OwnedEventId>::new()
        );
    }
}

async fn serve_missing_event(server: &MatrixMockServer, room: &RoomId) {
    get(
        server,
        format!("/_matrix/client/v3/rooms/{room}/event/$gone"),
    )
    .refuse(404, "M_NOT_FOUND")
    .await;
}

#[tokio::test]
async fn event_items_render_the_latest_valid_edit_and_skip_missing_events() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!pins:example.org");
    let client = joined_client(&server, &[room]).await;
    let formatted = |body: &str, html: &str| {
        json!({
            "msgtype": "m.text", "body": body,
            "format": "org.matrix.custom.html", "formatted_body": html,
        })
    };
    let edit = formatted("new rules", "<em>new</em> rules");
    serve_message(
        &server,
        room,
        message("$pinned", ALICE, 1, formatted("**rules**", "<b>rules</b>")),
        &[
            replacement("$edit", ALICE, 2, "$pinned", edit),
            replacement("$forged", MALLORY, 3, "$pinned", text("forged")),
        ],
    )
    .await;
    serve_missing_event(&server, room).await;

    let items = session_for(&server, client)
        .await
        .event_items(
            &room.to_owned(),
            &[
                event_id!("$pinned").to_owned(),
                event_id!("$gone").to_owned(),
            ],
        )
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    let item = &items[0];
    assert_eq!(item.event_id.as_deref(), Some(event_id!("$pinned")));
    assert_eq!(item.sender.as_deref(), Some(user_id!("@alice:example.org")));
    assert_eq!(item.timestamp, 1);
    let TimelineItemContentView::Message {
        body, html, edited, ..
    } = &item.content
    else {
        panic!("expected a message, got {:?}", item.content);
    };
    assert_eq!(body, "new rules");
    assert_eq!(html, "<em>new</em> rules");
    assert!(edited);
}

static SAVED: LazyLock<OwnedRoomId> =
    LazyLock::new(|| room_id!("!bookmarks:example.org").to_owned());

async fn preview_core(server: &MatrixMockServer) -> Arc<Core> {
    let client = joined_client(server, &[&SAVED]).await;
    let event = message("$saved", ALICE, 1, text("Saved message"));
    serve_message(server, &SAVED, event, &[]).await;
    get(
        server,
        format!(
            "/_matrix/client/v3/rooms/{}/state/m.room.member/{ALICE}",
            *SAVED
        ),
    )
    .once()
    .json(json!({
        "membership": "join", "displayname": "Room Alice",
        "avatar_url": "mxc://example.org/alice"
    }))
    .await;
    core_for(server, client).await
}

#[tokio::test]
async fn thread_lists_keep_server_counts_when_local_history_is_empty() {
    let server = MatrixMockServer::new().await;
    let core = preview_core(&server).await;
    let session = core.signed_in().unwrap();
    let _cache = session
        .client()
        .event_cache()
        .unwrap()
        .thread(&SAVED, event_id!("$saved"))
        .await
        .unwrap();
    let threads = |participated: bool, sender: &str, ts: u64| {
        let mut root = message("$saved", ALICE, 1, text("Saved message"));
        root["room_id"] = json!(*SAVED);
        root["unsigned"]["m.relations"]["m.thread"] = json!({
            "count": 2, "current_user_participated": participated,
            "latest_event": message("$latest", sender, ts, text("Latest reply")),
        });
        ResponseTemplate::new(200).set_body_json(json!({ "chunk": [root] }))
    };
    let endpoint = format!("/_matrix/client/v1/rooms/{}/threads", *SAVED);
    get(&server, endpoint.clone())
        .with(threads(false, ALICE, 2))
        .await;
    Mock::given(method("GET"))
        .and(path(endpoint))
        .and(query_param("include", "participated"))
        .respond_with(threads(true, "@bob:example.org", 2_000))
        .with_priority(1)
        .expect(1)
        .mount(server.server())
        .await;

    let result = session
        .list_thread_roots(&SAVED, None, false)
        .await
        .unwrap();
    let summary = result.roots[0].thread_summary.as_ref().unwrap();
    assert_eq!(summary.num_replies, 2);
    assert_eq!(summary.latest_body.as_deref(), Some("Latest reply"));

    let filtered = session.list_thread_roots(&SAVED, None, true).await.unwrap();
    assert_eq!(filtered.roots.len(), 1);
    let summary = filtered.roots[0].thread_summary.as_ref().unwrap();
    assert_eq!(summary.latest_timestamp, Some(2_000));
    assert_eq!(summary.latest_sender.as_deref(), Some("@bob:example.org"));
    assert_eq!(summary.current_user_participated, Some(true));
}

#[tokio::test]
async fn event_items_fetch_missing_sender_state_in_a_left_room() {
    let server = MatrixMockServer::new().await;
    let core = preview_core(&server).await;
    let session = core.signed_in().unwrap();
    server
        .sync_room(session.client(), LeftRoomBuilder::new(SAVED.clone()))
        .await;

    let items = session
        .event_items(&SAVED, &[event_id!("$saved").to_owned()])
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].sender_name.as_deref(), Some("Room Alice"));
    assert_eq!(
        items[0].sender_avatar.as_deref(),
        Some("mxc://example.org/alice")
    );
}

#[tokio::test]
async fn forwarding_media_from_a_private_room_keeps_the_attachment() {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, &[&SOURCE, &TARGET]).await;
    let video = json!({"msgtype": "m.video", "body": "seal.mp4", "url": "mxc://example.org/seal"});
    serve_message(&server, &SOURCE, message("$video", ALICE, 1, video), &[]).await;

    let sent = forwarded(&server, client, event_id!("$video"), None, true).await;

    assert_eq!(sent["msgtype"], "m.video");
    assert_eq!(sent["body"], "Forwarded message");
    assert_eq!(sent["filename"], "seal.mp4");
    assert_eq!(sent["url"], "mxc://example.org/seal");
    let origin = &sent[FORWARDED];
    assert_eq!(origin["origin_server_ts"], 1);
    assert_eq!(origin["content"]["url"], "mxc://example.org/seal");
    for hidden in ["room_id", "event_id", "sender"] {
        assert!(origin.get(hidden).is_none(), "{hidden}");
    }
}

#[tokio::test]
async fn forwarding_encrypted_media_to_an_unencrypted_room_sends_a_plain_copy() {
    let server = MatrixMockServer::new().await;
    let client = server
        .client_builder()
        .server_versions(vec![ruma::api::MatrixVersion::V1_11])
        .build()
        .await;
    server.sync_joined_room(&client, SOURCE.clone()).await;
    server.sync_joined_room(&client, TARGET.clone()).await;
    server.mock_room_state_encryption().plain().mount().await;

    let plaintext = b"a picture".to_vec();
    let mut cursor = std::io::Cursor::new(plaintext.clone());
    let mut encryptor = matrix_sdk_base::crypto::AttachmentEncryptor::new(&mut cursor);
    let mut ciphertext = Vec::new();
    encryptor.read_to_end(&mut ciphertext).unwrap();
    let keys = encryptor.finish();
    let file = |media: &str| {
        ruma::events::room::EncryptedFile::new(
            ruma::OwnedMxcUri::from(format!("mxc://example.org/{media}")),
            keys.encryption_info.clone(),
            keys.hashes.clone(),
        )
    };
    for media in ["sealed", "sealedthumb"] {
        get(
            &server,
            format!("/_matrix/client/v1/media/download/example.org/{media}"),
        )
        .with(ResponseTemplate::new(200).set_body_bytes(ciphertext.clone()))
        .await;
    }
    let content = json!({
        "msgtype": "m.image", "body": "cat.png", "file": file("sealed"),
        "info": {
            "mimetype": "image/png",
            "thumbnail_file": file("sealedthumb"),
            "thumbnail_info": {"mimetype": "image/png"}
        },
        "m.media_annotations": {"mxc://example.org/sealed": {"m.alt": {}}}
    });
    serve_message(&server, &SOURCE, message("$image", ALICE, 1, content), &[]).await;
    get(&server, "/_matrix/client/v1/media/config")
        .json(json!({"m.upload.size": 1_000_000}))
        .await;
    post(&server, "/_matrix/media/v3/upload")
        .and(wiremock::matchers::header("content-type", "image/png"))
        .and(move |request: &Request| request.body == plaintext)
        .times(2)
        .json(json!({
            "content_uri": "mxc://example.org/plain",
        }))
        .await;

    let sent = forwarded(&server, client, event_id!("$image"), None, true).await;

    let plain = "mxc://example.org/plain";
    assert_eq!(sent["msgtype"], "m.image");
    assert_eq!(sent["m.media_annotations"][plain], json!({"m.alt": {}}));
    for copy in [&sent, &sent[FORWARDED]["content"]] {
        assert_eq!(copy["url"], plain);
        assert_eq!(copy["info"]["thumbnail_url"], plain);
    }
    for leak in ["\"file\"", "thumbnail_file", "\"iv\"", "sealed"] {
        assert!(!sent.to_string().contains(leak), "{leak}");
    }
}

#[tokio::test]
async fn a_queued_message_is_cancelled_through_its_send_queue_handle() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    client.send_queue().set_enabled(false).await;
    let room_id = room_id!("!pending:example.org");
    let room = server.sync_joined_room(&client, room_id).await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    let params = serde_json::from_value::<SendParams>(json!({
        "room_id": room_id,
        "body": "queued",
    }))
    .unwrap();
    core.run(params).await.unwrap();
    let (echoes, _updates) = room.send_queue().subscribe().await.unwrap();
    let transaction_id = echoes[0].transaction_id.to_string();

    let handle = session
        .local_echo(&room_id.to_owned(), &transaction_id)
        .await
        .unwrap();
    assert!(handle.abort().await.unwrap());
    session
        .local_echo(&room_id.to_owned(), &transaction_id)
        .await
        .unwrap_err();
}

#[tokio::test]
async fn a_message_sent_while_an_earlier_one_waits_for_preview_images_is_queued_after_it() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!ordered:example.org");
    let client = joined_client(&server, &[room_id]).await;
    client.send_queue().set_enabled(false).await;
    let room = client.get_room(room_id).unwrap();
    server
        .mock_authenticated_media_config()
        .ok_default()
        .mount()
        .await;
    get(
        &server,
        "/_matrix/client/v1/media/download/example.org/temporary",
    )
    .with(
        ResponseTemplate::new(200)
            .set_body_bytes(b"preview thumbnail".as_slice())
            .set_delay(Duration::from_millis(500)),
    )
    .await;
    post(&server, "/_matrix/media/v3/upload")
        .json(json!({
            "content_uri": "mxc://example.org/persistent",
        }))
        .await;
    let core = core_for(&server, client).await;
    let preview = crate::link_previews::url_preview(
        "https://example.org".to_owned(),
        &json!({"og:title": "Example", "og:image": "mxc://example.org/temporary"}),
    )
    .unwrap();
    let first: SendParams = serde_json::from_value(json!({
        "room_id": room_id, "body": "https://example.org", "link_previews": [preview],
    }))
    .unwrap();
    let second: SendParams =
        serde_json::from_value(json!({ "room_id": room_id, "body": "second" })).unwrap();

    let first = tokio::spawn({
        let core = core.clone();
        async move { core.run(first).await }
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    core.run(second).await.unwrap();
    first.await.unwrap().unwrap();

    let queued = queued(&room).await;
    let bodies: Vec<_> = queued.iter().map(|content| &content["body"]).collect();
    assert_eq!(bodies, ["https://example.org", "second"]);
}

#[rstest]
#[tokio::test]
async fn sending_previews_validates_the_whitelist_and_honors_optout(
    #[values(false, true)] opt_out: bool,
    #[values(
        (BUNDLED_LINK_PREVIEWS, "matrix:matched_url"),
        (LEGACY_BUNDLED_LINK_PREVIEWS, "matched_url")
    )]
    (field, matched_url): (&str, &str),
) {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!pending:example.org");
    let client = joined_client(&server, &[room_id]).await;
    client.send_queue().set_enabled(false).await;
    let room = client.get_room(room_id).unwrap();
    let preview = |url: &str| {
        crate::link_previews::url_preview(url.to_owned(), &json!({ "og:title": "Example" }))
            .unwrap()
    };
    let params: SendParams = serde_json::from_value(json!({
        "room_id": room_id,
        "body": "https://example.org/allowed javascript:alert(1)",
        "link_previews": [
            preview("https://example.org/allowed"),
            preview("https://example.org/allowed"),
            preview("https://example.org/absent"),
            preview("javascript:alert(1)"),
        ],
        "no_link_previews": opt_out,
    }))
    .unwrap();

    core_for(&server, client).await.run(params).await.unwrap();

    let content = &queued(&room).await[0];
    let previews = content[field].as_array().unwrap();
    assert_eq!(previews.len(), usize::from(!opt_out));
    if !opt_out {
        assert_eq!(previews[0][matched_url], "https://example.org/allowed");
    }
}

#[tokio::test]
async fn editing_a_pending_reply_updates_the_queue_and_keeps_the_relation() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!pending:example.org");
    let client = joined_client(&server, &[room_id]).await;
    client.send_queue().set_enabled(false).await;
    let room = client.get_room(room_id).unwrap();
    let bob = user_id!("@bob:example.org");
    let target = message("$reply", bob.as_str(), 1, text("target"));
    serve_message(&server, room_id, target, &[]).await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    let timeline = session.timeline(&room_id.to_owned()).await.unwrap();
    let mut content = RoomMessageEventContent::text_plain("before");
    content.mentions = Some(super::outgoing_mentions(vec![bob.to_owned()], false));
    #[expect(clippy::disallowed_methods, reason = "an incoming reply fixture")]
    let relation = Reply::with_event_id(event_id!("$reply").to_owned());
    content.relates_to = Some(Relation::Reply(relation));
    let no_previews = object(json!({
        BUNDLED_LINK_PREVIEWS: [],
        LEGACY_BUNDLED_LINK_PREVIEWS: [],
    }));
    timeline
        .send_with_extra_content(content.into(), Some(no_previews))
        .await
        .unwrap();
    let transaction_id = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if let Some(id) = timeline
                .items()
                .await
                .iter()
                .find_map(|item| item.as_event()?.transaction_id().map(ToString::to_string))
            {
                break id;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();

    let edit: EditParams = serde_json::from_value(json!({
        "room_id": room_id, "transaction_id": transaction_id, "body": "after",
    }))
    .unwrap();
    core.run(edit).await.unwrap();

    let content = &queued(&room).await[0];
    assert_eq!(content["body"], "after");
    assert_eq!(
        content["m.relates_to"]["m.in_reply_to"]["event_id"],
        "$reply"
    );
    assert_eq!(content["m.mentions"]["user_ids"], json!([bob]));
    assert_eq!(content[BUNDLED_LINK_PREVIEWS], json!([]));
    assert_eq!(content[LEGACY_BUNDLED_LINK_PREVIEWS], json!([]));
}

#[tokio::test]
async fn an_edit_changes_only_the_queued_message_it_names() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!pending:example.org");
    let client = joined_client(&server, &[room_id]).await;
    client.send_queue().set_enabled(false).await;
    let room = client.get_room(room_id).unwrap();
    let core = core_for(&server, client).await;
    for body in ["first", "second"] {
        room.send_queue()
            .send(RoomMessageEventContent::text_plain(body).into())
            .await
            .unwrap();
    }
    let (echoes, _updates) = room.send_queue().subscribe().await.unwrap();

    let edit: EditParams = serde_json::from_value(json!({
        "room_id": room_id, "transaction_id": echoes[1].transaction_id, "body": "edited",
    }))
    .unwrap();
    core.run(edit).await.unwrap();

    let sent = queued(&room).await;
    let bodies: Vec<_> = sent.iter().map(|content| &content["body"]).collect();
    assert_eq!(bodies, ["first", "edited"]);
}

#[tokio::test]
async fn the_source_of_a_plain_event_has_no_encrypted_original() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!source:example.org");
    let client = joined_client(&server, &[room_id]).await;
    let event = message("$plain", ALICE, 1, text("hello"));
    serve_message(&server, room_id, event.clone(), &[]).await;
    let core = core_for(&server, client).await;

    let source = core
        .signed_in()
        .unwrap()
        .event_source(&room_id.to_owned(), &event_id!("$plain").to_owned(), true)
        .await
        .unwrap();

    let shown: Value = serde_json::from_str(&source.source).unwrap();
    assert_eq!(shown["content"], event["content"]);
    assert!(source.source.lines().count() > 1);
    assert!(!source.encrypted);
    assert!(source.original.is_none());
    assert!(source.encryption.is_none());
}

static THREAD: LazyLock<OwnedRoomId> = LazyLock::new(|| room_id!("!thread:example.org").to_owned());
static ROOT: LazyLock<OwnedEventId> = LazyLock::new(|| event_id!("$root").to_owned());

fn alice() -> EventFactory {
    EventFactory::new().room(THREAD.clone()).sender(User::Alice)
}

async fn threaded_client(server: &MatrixMockServer) -> matrix_sdk::Client {
    let client = joined_client(server, &[]).await;
    let factory = alice();
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(THREAD.clone())
                .add_timeline_event(factory.text_msg("root").event_id(ROOT.clone()))
                .add_timeline_event(
                    factory
                        .text_msg("reply")
                        .event_id(event_id!("$reply"))
                        .in_thread(ROOT.clone(), ROOT.clone()),
                ),
        )
        .await;
    client
}

async fn open_thread(core: &Arc<Core>) -> SubscriptionId {
    let session = core.signed_in().unwrap();
    let subscription = core.allocate_subscription();
    let timeline = session.thread_timeline(&THREAD, &ROOT).await.unwrap();
    session.state().subscriptions.open.lock().insert(
        subscription,
        crate::Subscription {
            tasks: Vec::new(),
            timeline: Some(timeline),
            overlay: None,
            thread_root: Some(ROOT.clone()),
            kind: crate::SubscriptionKind::FocusedTimeline(THREAD.clone()),
        },
    );
    subscription
}

#[tokio::test]
async fn reading_a_thread_sends_only_a_receipt_scoped_to_its_root() {
    let server = MatrixMockServer::new().await;
    let client = threaded_client(&server).await;
    post(
        &server,
        format!("/_matrix/client/v3/rooms/{}/receipt/m.read/$reply", *THREAD),
    )
    .and(wiremock::matchers::body_json(json!({"thread_id": "$root"})))
    .once()
    .json(json!({}))
    .await;
    post(
        &server,
        format!("/_matrix/client/v3/rooms/{}/read_markers", *THREAD),
    )
    .times(0)
    .json(json!({}))
    .await;
    let core = core_for(&server, client).await;
    let subscription = open_thread(&core).await;
    core.settings
        .private_receipts
        .store(false, Ordering::Relaxed);

    core.run(MarkReadParams {
        room_id: THREAD.clone(),
        event_id: Some(event_id!("$reply").to_owned()),
        thread_root: Some(ROOT.clone()),
        subscription: Some(subscription),
        fully_read: false,
    })
    .await
    .unwrap();
}

#[rstest]
#[case::a_reply("$reply", None, "$root")]
#[case::a_reaction_to_a_reply("$reaction", None, "$root")]
#[case::a_reply_seen_in_another_thread("$reply", Some("$other"), "$root")]
#[case::a_main_message("$main", None, "main")]
#[case::a_main_message_seen_in_a_thread("$main", Some("$root"), "main")]
#[case::the_root_seen_in_its_thread("$root", Some("$root"), "$root")]
#[tokio::test]
async fn a_receipt_names_the_thread_of_its_event(
    #[case] read: &str,
    #[case] viewed: Option<&str>,
    #[case] thread: &str,
) {
    let server = MatrixMockServer::new().await;
    let client = threaded_client(&server).await;
    let factory = alice();
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(THREAD.clone())
                .add_timeline_event(
                    factory
                        .reaction(event_id!("$reply"), "x")
                        .event_id(event_id!("$reaction")),
                )
                .add_timeline_event(factory.text_msg("main").event_id(event_id!("$main"))),
        )
        .await;
    post_match(
        &server,
        format!("^/_matrix/client/v3/rooms/{}/receipt/m.read/.*$", *THREAD),
    )
    .once()
    .json(json!({}))
    .await;
    let core = core_for(&server, client).await;
    core.settings
        .private_receipts
        .store(false, Ordering::Relaxed);

    core.run(MarkReadParams {
        room_id: THREAD.clone(),
        event_id: Some(read.try_into().unwrap()),
        thread_root: viewed.map(|root| root.try_into().unwrap()),
        subscription: None,
        fully_read: false,
    })
    .await
    .unwrap();

    assert_eq!(
        sent(&server, "/receipt/m.read/").await,
        json!({ "thread_id": thread })
    );
}

#[tokio::test]
async fn reacting_to_a_thread_reply_reads_the_thread_up_to_the_reaction() {
    let server = MatrixMockServer::new().await;
    let client = server
        .client_builder()
        .on_builder(|builder| builder.with_threading_support(crate::session::THREADING_SUPPORT))
        .build()
        .await;
    let me = client.user_id().unwrap().to_owned();
    let factory = alice();
    server.mock_room_state_encryption().plain().mount().await;
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(THREAD.clone())
                .add_timeline_event(factory.text_msg("root").event_id(ROOT.clone()).server_ts(1))
                .add_timeline_event(
                    factory
                        .text_msg("reply")
                        .event_id(event_id!("$reply"))
                        .in_thread(ROOT.clone(), ROOT.clone())
                        .server_ts(2),
                )
                .add_receipt(
                    factory
                        .read_receipts()
                        .add(
                            event_id!("$reply"),
                            &me,
                            ReceiptType::Read,
                            ReceiptThread::Thread(ROOT.clone()),
                        )
                        .into_event(),
                ),
        )
        .await;
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(THREAD.clone()).add_timeline_event(
                factory
                    .reaction(event_id!("$reply"), "x")
                    .sender(&me)
                    .event_id(event_id!("$reaction"))
                    .server_ts(3),
            ),
        )
        .await;

    let diagnostics = core_for(&server, client)
        .await
        .run(UnreadDiagnosticsParams {
            room_id: THREAD.clone(),
            thread_roots: vec![ROOT.clone()],
        })
        .await
        .unwrap();

    let thread = &diagnostics.threads[0];
    assert_eq!(thread.read.unread, 0);
    assert_eq!(thread.read.receipt_event_id.as_deref(), Some("$reaction"));
    assert_eq!(thread.receipt_timestamp, Some(3));
}

#[tokio::test]
async fn a_thread_timeline_is_already_at_its_end_going_forward() {
    let server = MatrixMockServer::new().await;
    let client = threaded_client(&server).await;
    let core = core_for(&server, client).await;
    let subscription = open_thread(&core).await;

    let result = core
        .run(PaginateParams {
            subscription,
            direction: PaginationDirection::Forward,
            count: 20,
        })
        .await;

    assert!(matches!(
        result,
        Ok(PaginateOk {
            direction: PaginationDirection::Forward,
            reached_end: true,
            added: false,
        })
    ));
}

#[test]
fn an_edit_keeps_the_preview_opt_out_but_not_stale_bundled_previews() {
    let bundle = json!([{ "matrix:matched_url": "https://old.example" }]);
    let kept = super::preview_keys(&json!({
        "type": "m.room.message",
        "content": {
            "body": "https://old.example",
            BUNDLED_LINK_PREVIEWS: bundle,
            LEGACY_BUNDLED_LINK_PREVIEWS: json!([]),
        },
    }));
    assert!(!kept.contains_key(BUNDLED_LINK_PREVIEWS));
    assert_eq!(kept[LEGACY_BUNDLED_LINK_PREVIEWS], json!([]));
}

#[tokio::test]
async fn reply_to_an_unloadable_event_falls_back_to_a_plain_relation() {
    let server = MatrixMockServer::new().await;
    let room = room_id!("!reply:example.org");
    let client = joined_client(&server, &[room]).await;
    serve_missing_event(&server, room).await;

    let content = session_for(&server, client)
        .await
        .with_reply(
            &room.to_owned(),
            RoomMessageEventContent::text_plain("hi"),
            Some(OutgoingReply::to(event_id!("$gone").to_owned())),
            "test",
        )
        .await
        .unwrap();

    assert!(matches!(
        content.relates_to,
        Some(Relation::Reply(reply))
            if reply.in_reply_to.event_id == event_id!("$gone")
    ));
}

#[tokio::test]
async fn an_uncached_reply_target_becomes_a_plain_relation_without_a_fetch() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room = server
        .sync_joined_room(&client, room_id!("!media:example.org"))
        .await;

    let target = OutgoingReply::to(event_id!("$gone").to_owned());
    let (reply, relation) = crate::outgoing::cached_reply(&room, Some(target)).await;

    assert!(reply.is_none());
    assert_eq!(
        crate::outgoing::with_relation(None, relation),
        Some(object(
            json!({ "m.relates_to": { "m.in_reply_to": { "event_id": "$gone" } } })
        ))
    );
    let requests = requests(&server).await;
    assert!(
        requests
            .iter()
            .all(|request| !request.url.path().contains("/event/"))
    );
}

#[tokio::test]
async fn a_thread_message_falls_back_to_the_latest_thread_event() {
    let server = MatrixMockServer::new().await;
    let client = threaded_client(&server).await;
    let factory = alice();
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(THREAD.clone())
                .add_timeline_event(
                    factory
                        .text_msg("latest")
                        .event_id(event_id!("$latest"))
                        .in_thread(ROOT.clone(), event_id!("$reply")),
                )
                .add_timeline_event(
                    factory
                        .reaction(event_id!("$latest"), "👍")
                        .event_id(event_id!("$reaction")),
                ),
        )
        .await;
    let session = session_for(&server, client).await;

    let reply = session
        .outgoing_reply(&THREAD, None, Some(&ROOT), false)
        .await
        .unwrap();
    let content = session
        .with_reply(
            &THREAD,
            RoomMessageEventContent::text_plain("hi"),
            reply,
            "test",
        )
        .await
        .unwrap();

    assert!(matches!(
        content.relates_to,
        Some(Relation::Thread(thread))
            if thread.event_id == *ROOT
                && thread.is_falling_back
                && thread.in_reply_to.as_ref().is_some_and(|reply| reply.event_id == event_id!("$latest"))
    ));
}
