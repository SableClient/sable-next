use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use futures_util::{StreamExt, pin_mut};
use matrix_sdk::event_cache::PaginationStatus;
use matrix_sdk::send_queue::{LocalEchoContent, RoomSendQueueUpdate};
use matrix_sdk::test_utils::mocks::{
    MatrixMockServer, RoomContextResponseTemplate, RoomMessagesResponseTemplate,
    RoomRelationsResponseTemplate,
};
use matrix_sdk::{Client, Room, RoomState};
use matrix_sdk_test::event_factory::{EventBuilder, EventFactory};
use matrix_sdk_test::{JoinedRoomBuilder, User};
use matrix_sdk_ui::eyeball_im::VectorDiff;
use matrix_sdk_ui::room_list_service::RoomListItem;
use matrix_sdk_ui::sync_service::{State as SyncState, SyncService};
use matrix_sdk_ui::timeline::{
    EventSendState, EventTimelineItem, Timeline, TimelineEventItemId, TimelineItem,
};
use parking_lot::Mutex;
use rstest::rstest;
use ruma::events::key::verification::done::KeyVerificationDoneEventContent;
use ruma::events::poll::start::PollKind;
use ruma::events::poll::unstable_start::{
    NewUnstablePollStartEventContent, UnstablePollAnswer, UnstablePollAnswers,
    UnstablePollStartContentBlock, UnstablePollStartEventContent,
};
use ruma::events::receipt::{ReceiptEventContent, ReceiptThread, ReceiptType};
use ruma::events::relation::Reference;
use ruma::events::room::member::MembershipState;
use ruma::events::room::message::{
    ImageMessageEventContent, MessageType, RoomMessageEventContent,
    RoomMessageEventContentWithoutRelation,
};
use ruma::events::{
    AnySyncStateEvent, AnySyncTimelineEvent, AnyTimelineEvent, Mentions, StateEventType,
};
use ruma::push::Ruleset;
use ruma::serde::Raw;
use ruma::{
    EventId, MilliSecondsSinceUnixEpoch, OwnedRoomId, RoomId, UInt, UserId, event_id, mxc_uri,
    room_id, uint, user_id,
};
use serde_json::{Value, json};
use wiremock::matchers::{body_json, body_partial_json, body_string, method, path, query_param};
use wiremock::{Mock, Request, ResponseTemplate};

use crate::api::account::{
    AvatarEditView, DataParams, SetDataParams, SetProfileOverrideParams, SubscribeBookmarksParams,
};
use crate::api::messages::{
    MediaConfigParams, RedactParams, SendGifParams, SendLocationParams, SendParams,
    SendRawEventParams, SendStickerParams,
};
use crate::api::packs::ConvertLegacyParams;
use crate::api::room_state::{EnableEncryptionParams, EventParams, SendEventParams};
use crate::api::rooms::{CreateParams, OpenParams};
use crate::api::timeline::{
    MarkReadParams, MarkUnreadParams, ReadMarkerParams, SetPinnedParams, SubscribeParams,
    TimelineFocusView, UnsubscribeParams, WarmRoomsParams,
};
use crate::nicknames::Nicknames;
use crate::personas::PER_MESSAGE_PROFILE;
use crate::protocol::{
    CoreEvent, FieldEdit, MediaPreviewsView, MentionView, MessageShieldCode, MessageShieldView,
    PollView, ProfileOverrideView, RoomListItemView, RpcCode, RpcError, SubscriptionId,
    TimelineItemContentView, TimelineItemView, TimelineVisibility,
};
use crate::session::{self, Session};
use crate::store::MemorySessionStore;
use crate::subscriptions::MAX_WARM_ROOMS;
use crate::test_support::{
    get, get_match, joined_client, message, next_event, post, post_match, put, put_match, raw,
    sent, set_session, signed_in_core,
};
use crate::timelines::build_room_timeline;
use crate::view::{self, Highlights, LocalContent};
use crate::{Core, pin_marker, room_view};

async fn joined(rooms: &[&RoomId]) -> (MatrixMockServer, Client) {
    let server = MatrixMockServer::new().await;
    let client = joined_client(&server, rooms).await;
    (server, client)
}

async fn core_for(server: &MatrixMockServer, client: Client) -> Arc<Core> {
    signed_in_core(server, client).await.0
}

async fn signed_in(rooms: &[&RoomId]) -> (MatrixMockServer, Arc<Core>) {
    let (server, client) = joined(rooms).await;
    let core = core_for(&server, client).await;
    (server, core)
}

/// A client that synced `room`, which is not encrypted.
async fn synced(room: JoinedRoomBuilder) -> (MatrixMockServer, Room) {
    let (server, client) = joined(&[]).await;
    let room = server.sync_room(&client, room).await;
    (server, room)
}

/// A client that synced `event` in an encrypted room.
async fn encrypted(
    room_id: &RoomId,
    event: impl Into<Raw<AnySyncTimelineEvent>>,
) -> (MatrixMockServer, Room) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    server
        .mock_room_state_encryption()
        .encrypted()
        .mount()
        .await;
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.room_encryption())
        .add_timeline_event(event);
    let room = server.sync_room(&client, room).await;
    (server, room)
}

async fn threaded_client() -> (MatrixMockServer, Client) {
    let server = MatrixMockServer::new().await;
    let client = server
        .client_builder()
        .on_builder(|builder| builder.with_threading_support(session::THREADING_SUPPORT))
        .build()
        .await;
    server.mock_room_state_encryption().plain().mount().await;
    (server, client)
}

async fn live(room: &Room) -> Timeline {
    build_room_timeline(room, &TimelineFocusView::Live, false)
        .await
        .unwrap()
}

fn view(item: &Arc<TimelineItem>, me: Option<&UserId>) -> TimelineItemView {
    view::timeline_item(item, me, &Highlights::default(), &LocalContent::default())
}

async fn views(room: &Room, hidden_events: bool) -> Vec<TimelineItemView> {
    let timeline = build_room_timeline(room, &TimelineFocusView::Live, hidden_events)
        .await
        .unwrap();
    let items = timeline.items().await;
    items
        .iter()
        .map(|item| view(item, room.client().user_id()))
        .collect()
}

fn find_view(views: Vec<TimelineItemView>, event_id: &EventId) -> TimelineItemView {
    views
        .into_iter()
        .find(|view| view.event_id.as_deref() == Some(event_id))
        .unwrap()
}

/// The first timeline event that matches `wanted`, once there is one.
async fn event_once(
    timeline: &Timeline,
    wanted: impl Fn(&EventTimelineItem) -> bool,
) -> Arc<TimelineItem> {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let items = timeline.items().await;
            if let Some(item) = items
                .iter()
                .find(|item| item.as_event().is_some_and(&wanted))
            {
                break item.clone();
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the event never reached the timeline")
}

async fn subscribe(core: &Arc<Core>, room_id: &RoomId, focus: TimelineFocusView) -> SubscriptionId {
    let params = SubscribeParams {
        room_id: room_id.to_owned(),
        focus,
        hidden_events: false,
    };
    core.run(params).await.unwrap().subscription
}

async fn requests(server: &MatrixMockServer) -> Vec<Request> {
    server.server().received_requests().await.unwrap()
}

#[tokio::test]
async fn started_sync_recovers_after_an_offline_failure() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    server
        .mock_sliding_sync()
        .error_unrecognized()
        .expect(1..)
        .mount()
        .await;
    let versions_failure = server.mock_versions().error500().mount_as_scoped().await;

    let sync_service = session::start_sync(client).await.unwrap();
    let mut states = sync_service.state();
    let offline_state = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            let state = states.next().await.expect("open sync state stream");
            if matches!(state, SyncState::Offline | SyncState::Error(_)) {
                break state;
            }
        }
    })
    .await
    .expect("sync failure state");

    assert!(matches!(offline_state, SyncState::Offline));

    drop(versions_failure);
    server.mock_versions().ok().expect(1..).mount().await;
    let recovered_state = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            let state = states.next().await.expect("open sync state stream");
            if matches!(state, SyncState::Running) {
                break state;
            }
        }
    })
    .await
    .expect("sync recovery state");

    assert!(matches!(recovered_state, SyncState::Running));
    sync_service.stop().await;
}

async fn event_ids(timeline: &Timeline) -> Vec<String> {
    let items = timeline.items().await;
    items
        .iter()
        .filter_map(|item| item.as_event()?.event_id().map(ToString::to_string))
        .collect()
}

#[tokio::test]
async fn a_plaintext_message_in_an_encrypted_room_is_flagged() {
    let room_id = room_id!("!clear:example.org");
    let event_id = event_id!("$clear");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let clear = factory.text_msg("in the clear").event_id(event_id);
    let (_server, room) = encrypted(room_id, clear).await;

    assert_eq!(
        find_view(views(&room, false).await, event_id).shield,
        Some(MessageShieldView {
            code: MessageShieldCode::SentInClear,
            critical: true,
        })
    );
}

#[rstest]
#[tokio::test]
async fn a_redacted_message_in_an_encrypted_room_has_no_shield(
    #[values("m.room.message", "m.room.encrypted")] event_type: &str,
) {
    let event_id = event_id!("$redacted");
    let event = json!({
        "type": event_type,
        "event_id": event_id,
        "sender": User::Alice.to_string(),
        "origin_server_ts": 1_700_000_000_000_u64,
        "content": {},
        "unsigned": { "redacted_because": {
            "type": "m.room.redaction",
            "event_id": "$redaction",
            "sender": User::Alice.to_string(),
            "origin_server_ts": 1_700_000_000_001_u64,
            "content": { "redacts": event_id },
        } },
    });
    let (_server, room) = encrypted(room_id!("!redacted:example.org"), raw(&event)).await;

    let view = find_view(views(&room, false).await, event_id);
    assert!(matches!(
        view.content,
        TimelineItemContentView::Redacted { .. }
    ));
    assert_eq!(view.shield, None);
}

#[tokio::test]
async fn a_message_the_server_redacted_on_ban_reads_as_deleted_by_the_moderator() {
    let room_id = room_id!("!banned:example.org");
    let event_id = event_id!("$spam");
    let event = json!({
        "type": "m.room.message",
        "event_id": event_id,
        "sender": "@spam:example.org",
        "origin_server_ts": 1_700_000_000_000_u64,
        "content": {},
        "unsigned": { "redacted_because": {
            "type": "m.room.member",
            "event_id": "$ban",
            "sender": "@mod:example.org",
            "state_key": "@spam:example.org",
            "origin_server_ts": 1_700_000_000_001_u64,
            "content": {
                "membership": "ban",
                "reason": "flooding",
                "org.matrix.msc4293.redact_events": true,
            },
        } },
    });
    let (_server, room) =
        synced(JoinedRoomBuilder::new(room_id).add_timeline_event(raw(&event))).await;

    assert!(matches!(
        find_view(views(&room, false).await, event_id).content,
        TimelineItemContentView::Redacted {
            reason: Some(ref reason),
            redacted_by: Some(ref by),
            pruned: false,
            ..
        } if reason == "flooding" && by == "@mod:example.org"
    ));
}

#[tokio::test]
async fn a_redacted_redaction_that_lost_its_target_is_not_a_deleted_message() {
    let room_id = room_id!("!scrubbed:example.org");
    let event_id = event_id!("$redaction");
    let event = json!({
        "type": "m.room.redaction",
        "event_id": event_id,
        "sender": User::Alice.to_string(),
        "origin_server_ts": 1_700_000_000_000_u64,
        "content": {},
        "unsigned": { "redacted_because": {
            "type": "m.room.redaction",
            "event_id": "$scrub",
            "sender": User::Alice.to_string(),
            "origin_server_ts": 1_700_000_000_001_u64,
            "redacts": event_id,
            "content": {},
        } },
    });
    let (_server, room) =
        synced(JoinedRoomBuilder::new(room_id).add_timeline_event(raw(&event))).await;

    assert!(matches!(
        find_view(views(&room, false).await, event_id).content,
        TimelineItemContentView::HiddenEvent { ref event_type, .. }
            if event_type == "m.room.redaction"
    ));
}

#[tokio::test]
async fn only_a_state_change_that_came_encrypted_is_hidden_as_forged() {
    let room_id = room_id!("!forged:example.org");
    let member_id = event_id!("$member");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let member = factory
        .member(user_id!("@alice:example.org"))
        .membership(MembershipState::Join)
        .display_name("Alice")
        .event_id(member_id);
    let (_server, room) = encrypted(room_id, member).await;

    let member = find_view(views(&room, false).await, member_id);
    assert_eq!(member.shield, None);
    assert_ne!(member.visibility, TimelineVisibility::Hidden);
    let item = live(&room).await.item_by_event_id(member_id).await.unwrap();
    assert!(!view::forged_state(false, item.content()));
    assert!(view::forged_state(true, item.content()));
}

#[tokio::test]
async fn live_timeline_receives_sync_and_reconciles_a_limited_gap() {
    let room_id = room_id!("!timeline:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let old = factory.text_msg("old").event_id(event_id!("$old"));
    let (server, room) = synced(JoinedRoomBuilder::new(room_id).add_timeline_event(old)).await;
    let timeline = live(&room).await;
    let (_, mut stream) = timeline.subscribe().await;

    server
        .sync_room(
            &room.client(),
            JoinedRoomBuilder::new(room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("gap")
                .add_timeline_event(factory.text_msg("new").event_id(event_id!("$new"))),
        )
        .await;

    tokio::time::timeout(Duration::from_secs(1), stream.next())
        .await
        .expect("timeline update")
        .expect("open timeline stream");
    assert_eq!(event_ids(&timeline).await, ["$new"]);
}

#[tokio::test]
async fn live_timeline_back_paginates_through_the_event_cache() {
    let room_id = room_id!("!pagination:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let (server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .set_timeline_limited()
            .set_timeline_prev_batch("previous")
            .add_timeline_event(factory.text_msg("latest").event_id(event_id!("$latest"))),
    )
    .await;
    let timeline = live(&room).await;

    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(vec![
            factory.text_msg("older").event_id(event_id!("$older")),
        ]))
        .mock_once()
        .mount()
        .await;

    timeline.paginate_backwards(10).await.unwrap();
    assert_eq!(event_ids(&timeline).await, ["$older", "$latest"]);
}

#[tokio::test]
async fn a_root_counts_replies_loaded_by_opening_its_thread() {
    let room_id = room_id!("!thread-count:example.org");
    let thread_root = event_id!("$root");
    let factory = EventFactory::new().room(room_id).sender(User::Bob);
    let (server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.text_msg("root").event_id(thread_root)),
    )
    .await;
    server
        .mock_room_relations()
        .match_target_event(thread_root.to_owned())
        .ok(RoomRelationsResponseTemplate::default().events(vec![
            factory
                .text_msg("reply")
                .event_id(event_id!("$reply"))
                .in_thread(thread_root, thread_root),
        ]))
        .mount()
        .await;

    let focus = TimelineFocusView::Thread {
        root_event_id: thread_root.to_owned(),
    };
    let thread = build_room_timeline(&room, &focus, false).await.unwrap();
    thread.paginate_backwards(10).await.unwrap();
    assert!(event_ids(&thread).await.contains(&"$reply".to_owned()));

    let summary = find_view(views(&room, false).await, thread_root).thread_summary;
    assert_eq!(summary.map(|summary| summary.num_replies), Some(1));
}

#[tokio::test]
async fn hidden_events_admit_only_events_the_sdk_can_render_and_place() {
    let room_id = room_id!("!hidden:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let target = event_id!("$target");
    let edit = RoomMessageEventContent::text_plain("edited").into();
    let done = KeyVerificationDoneEventContent::new(Reference::new(target.to_owned()));
    let custom = json!({
        "type": "com.example.custom",
        "event_id": "$custom",
        "sender": User::Alice.as_str(),
        "origin_server_ts": 9,
        "content": {"m.relates_to": {"rel_type": "m.thread", "event_id": target}},
    });
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.text_msg("target").event_id(target))
            .add_timeline_event(factory.reaction(target, "👍").event_id(event_id!("$react")))
            .add_timeline_event(
                factory
                    .text_msg("edited")
                    .edit(target, edit)
                    .event_id(event_id!("$edit")),
            )
            .add_timeline_event(factory.event(done).event_id(event_id!("$done")))
            .add_timeline_event(raw(&custom)),
    )
    .await;
    let timeline = build_room_timeline(&room, &TimelineFocusView::Live, true)
        .await
        .unwrap();

    assert_eq!(event_ids(&timeline).await, ["$target", "$done"]);
}

#[tokio::test]
async fn a_failed_send_wedges_the_room_queue_until_it_is_re_enabled() {
    let (server, room) = synced(JoinedRoomBuilder::new(room_id!("!wedged:example.org"))).await;
    let (_, mut updates) = room.send_queue().subscribe().await.unwrap();

    let failing = server.mock_room_send().error500().mount_as_scoped().await;
    room.send_queue()
        .send(RoomMessageEventContent::text_plain("first").into())
        .await
        .unwrap();
    let recoverable = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if let Ok(RoomSendQueueUpdate::SendError { is_recoverable, .. }) = updates.recv().await
            {
                break is_recoverable;
            }
        }
    })
    .await
    .expect("a send failure");
    assert!(recoverable, "a 500 leaves the request queued, not wedged");
    drop(failing);

    let unused = server
        .mock_room_send()
        .ok(event_id!("$never"))
        .expect(0)
        .mount_as_scoped()
        .await;
    room.send_queue()
        .send(RoomMessageEventContent::text_plain("second").into())
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    drop(unused);

    let sending = server
        .mock_room_send()
        .ok(event_id!("$sent"))
        .expect(1..)
        .mount_as_scoped()
        .await;
    room.client().send_queue().set_enabled(true).await;
    tokio::time::timeout(Duration::from_secs(2), async {
        while !matches!(
            updates.recv().await,
            Ok(RoomSendQueueUpdate::SentEvent { .. })
        ) {}
    })
    .await
    .expect("re-enabling drains the queue");
    drop(sending);
}

const MAX_EVENT_CONTENT_BYTES: usize = 65_536;

#[rstest]
#[tokio::test]
async fn a_forbidden_image_does_not_block_later_messages(#[values(400, 403)] status: u16) {
    let (server, room) = synced(JoinedRoomBuilder::new(room_id!(
        "!rejected-image:example.org"
    )))
    .await;
    let core = core_for(&server, room.client()).await;
    core.signed_in().unwrap().watch_send_queue();
    let queue = room.send_queue();
    queue.set_enabled(false);
    let (_, mut updates) = queue.subscribe().await.unwrap();

    put_match(
        &server,
        "/_matrix/client/v3/rooms/.*/send/m.room.message/.*",
    )
    .and(body_partial_json(json!({"msgtype": "m.image"})))
    .once()
    .with(ResponseTemplate::new(status).set_body_json(json!({
        "errcode": "M_FORBIDDEN",
        "error": "Images are not allowed in this room",
    })))
    .await;
    server
        .mock_room_send()
        .body_matches_partial_json(json!({"msgtype": "m.text"}))
        .ok(event_id!("$text"))
        .expect(2)
        .mount()
        .await;

    let image = ImageMessageEventContent::plain(
        "image.png".to_owned(),
        mxc_uri!("mxc://example.org/image").to_owned(),
    );
    let rejected = queue
        .send(RoomMessageEventContent::new(MessageType::Image(image)).into())
        .await
        .unwrap();
    let queued = queue
        .send(RoomMessageEventContent::text_plain("already queued").into())
        .await
        .unwrap();
    queue.set_enabled(true);

    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if let RoomSendQueueUpdate::SendError {
                transaction_id,
                is_recoverable,
                ..
            } = updates.recv().await.unwrap()
            {
                assert_eq!(transaction_id, rejected.transaction_id());
                assert!(!is_recoverable);
                break;
            }
        }
    })
    .await
    .expect("the image was rejected");

    let following = queue
        .send(RoomMessageEventContent::text_plain("after rejection").into())
        .await
        .unwrap();
    let sent = tokio::time::timeout(Duration::from_secs(3), async {
        let mut sent = Vec::new();
        while sent.len() < 2 {
            if let RoomSendQueueUpdate::SentEvent { transaction_id, .. } =
                updates.recv().await.unwrap()
            {
                sent.push(transaction_id);
            }
        }
        sent
    })
    .await
    .expect("later messages are sent without retrying or cancelling the image");
    assert_eq!(sent, [queued.transaction_id(), following.transaction_id()]);

    let (echoes, _) = queue.subscribe().await.unwrap();
    assert_eq!(echoes.len(), 1);
    assert_eq!(echoes[0].transaction_id, rejected.transaction_id());
    assert!(matches!(
        echoes[0].content,
        LocalEchoContent::Event {
            send_error: Some(_),
            ..
        }
    ));
    assert!(rejected.abort().await.unwrap());
}

#[tokio::test]
async fn oversized_sends_return_message_too_large() {
    let room_id = room_id!("!oversized:example.org");
    let (server, room) = synced(JoinedRoomBuilder::new(room_id)).await;
    room.send_queue().set_enabled(false);
    let core = core_for(&server, room.client()).await;

    let body = "x".repeat(MAX_EVENT_CONTENT_BYTES + 1);
    let send: SendParams =
        serde_json::from_value(json!({ "room_id": room_id, "body": body })).unwrap();
    let error = core.run(send).await.unwrap_err();

    assert!(matches!(error.code, RpcCode::MessageTooLarge), "{error:?}");
    assert!(room.send_queue().subscribe().await.unwrap().0.is_empty());
}

#[tokio::test]
async fn oversized_direct_sends_return_message_too_large() {
    let room_id = room_id!("!oversized-raw:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    put_match(&server, "/_matrix/client/v3/rooms/.*/send/.*")
        .once()
        .refuse(413, "M_TOO_LARGE")
        .await;

    let body = "x".repeat(MAX_EVENT_CONTENT_BYTES + 1);
    let send: SendRawEventParams = serde_json::from_value(json!({
        "room_id": room_id,
        "event_type": "m.room.message",
        "content": { "msgtype": "m.text", "body": body },
    }))
    .unwrap();
    let error = core.run(send).await.unwrap_err();

    assert!(matches!(error.code, RpcCode::MessageTooLarge), "{error:?}");
}

#[tokio::test]
async fn permalink_timeline_loads_and_contains_its_target() {
    let room_id = room_id!("!permalink:example.org");
    let target = event_id!("$target");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let (server, room) = synced(JoinedRoomBuilder::new(room_id)).await;
    server
        .mock_room_event_context()
        .match_event_id()
        .ok(RoomContextResponseTemplate::new(
            factory.text_msg("target").event_id(target).into_event(),
        ))
        .mock_once()
        .mount()
        .await;

    let focus = TimelineFocusView::Event {
        event_id: target.to_owned(),
    };
    let timeline = build_room_timeline(&room, &focus, false).await.unwrap();
    assert_eq!(event_ids(&timeline).await, [target.as_str()]);
}

#[tokio::test]
async fn custom_room_state_reads_from_the_server_when_not_in_the_store() {
    let room_id = room_id!("!banner:example.org");
    let event_type = "page.codeberg.everypizza.room.banner";
    let (server, core) = signed_in(&[room_id]).await;
    get(
        &server,
        format!("/_matrix/client/v3/rooms/{room_id}/state/{event_type}/"),
    )
    .json(json!({
        "type": event_type,
        "content": { "url": "mxc://example.org/banner" }
    }))
    .await;

    assert_eq!(
        read_state(&core, room_id, event_type).await,
        Some(json!({"url": "mxc://example.org/banner"}))
    );
}

async fn read_state(core: &Arc<Core>, room_id: &RoomId, event_type: &str) -> Option<Value> {
    let params = EventParams {
        room_id: room_id.to_owned(),
        event_type: event_type.to_owned(),
        state_key: String::new(),
    };
    core.run(params).await.unwrap().map(|json| json.0)
}

#[tokio::test]
async fn reopening_a_room_reuses_the_state_it_probed() {
    let room_id = room_id!("!probe:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    get(&server, format!("/_matrix/client/v3/rooms/{room_id}/state"))
        .once()
        .json(json!([{
            "type": "moe.sable.room.abbreviations",
            "state_key": "",
            "sender": "@alice:example.org",
            "event_id": "$abbr",
            "origin_server_ts": 1,
            "content": { "terms": { "HS": "homeserver" } }
        }]))
        .await;
    get_match(&server, r"/state/[^/]+/$")
        .refuse(404, "M_NOT_FOUND")
        .await;

    for _ in 0..2 {
        let room_id = room_id.to_owned();
        core.run(OpenParams { room_id }).await.unwrap();
    }

    assert_eq!(
        read_state(&core, room_id, "moe.sable.room.abbreviations").await,
        Some(json!({ "terms": { "HS": "homeserver" } }))
    );
    assert_eq!(
        read_state(&core, room_id, "moe.sable.room.member_list").await,
        None
    );

    let tags = "/in.cinny.room.power_level_tags/";
    let per_key = requests(&server)
        .await
        .iter()
        .filter(|request| request.url.path().ends_with(tags))
        .count();
    assert!(per_key <= 1, "power level tags fetched {per_key} times");
}

#[tokio::test]
async fn a_synced_state_event_drops_the_room_state_snapshot() {
    let room_id = room_id!("!snapshot:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    get(&server, format!("/_matrix/client/v3/rooms/{room_id}/state"))
        .times(2)
        .json(json!([]))
        .await;

    let session = core.signed_in().unwrap();
    session.watch_room_state();
    session.room_state_snapshot(room_id).await.unwrap();
    session.room_state_snapshot(room_id).await.unwrap();
    let topic = EventFactory::new()
        .sender(user_id!("@alice:example.org"))
        .room_topic("changed");
    server
        .sync_room(
            session.client(),
            JoinedRoomBuilder::new(room_id).add_state_event(topic),
        )
        .await;
    session.room_state_snapshot(room_id).await.unwrap();
}

#[tokio::test]
async fn a_limited_sync_right_after_a_member_load_does_not_refetch_members() {
    let room_id = room_id!("!members:example.org");
    let (server, client) = joined(&[room_id]).await;
    get(
        &server,
        format!("/_matrix/client/v3/rooms/{room_id}/members"),
    )
    .once()
    .json(json!({ "chunk": [] }))
    .await;

    let core = core_for(&server, client.clone()).await;
    let members = || crate::api::members::ListParams {
        room_id: room_id.to_owned(),
        memberships: Vec::new(),
    };
    core.run(members()).await.unwrap();
    let limited = JoinedRoomBuilder::new(room_id).set_timeline_limited();
    let room = server.sync_room(&client, limited).await;
    assert!(!room.are_members_synced());
    core.run(members()).await.unwrap();
}

#[tokio::test]
async fn a_refused_pin_puts_back_the_marker_it_advanced() {
    let room_id = room_id!("!pins:example.org");
    let [first, second] = [event_id!("$a"), event_id!("$b")].map(ToOwned::to_owned);
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let seen = vec![first.clone()];
    let marker = json!({
        "hash": pin_marker::pins_hash(&seen), "count": 1, "last_seen_id": "$a",
    });
    let advanced = json!({
        "hash": pin_marker::pins_hash(&[first, second.clone()]), "count": 2, "last_seen_id": "$b",
    });
    let (server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_state_event(factory.room_pinned_events(seen))
            .add_account_data(raw(&json!({
                "type": "moe.sable.app.pins_read_marker", "content": marker,
            }))),
    )
    .await;
    for body in [advanced, marker] {
        put_match(&server, "/account_data/moe.sable.app.pins_read_marker$")
            .and(body_json(body))
            .once()
            .json(json!({}))
            .await;
    }
    server
        .mock_set_room_pinned_events()
        .unauthorized()
        .mount()
        .await;

    let core = core_for(&server, room.client()).await;
    let pin = SetPinnedParams {
        room_id: room_id.to_owned(),
        event_id: second,
        pinned: true,
    };
    core.run(pin).await.unwrap_err();
}

fn clear_override(user_id: &str) -> SetProfileOverrideParams {
    SetProfileOverrideParams {
        user_id: user_id.try_into().unwrap(),
        display_name: FieldEdit::Clear,
        avatar: AvatarEditView::Clear,
        color: FieldEdit::Clear,
    }
}

#[tokio::test]
async fn a_stable_profile_override_is_written_back_plain() {
    let (server, core) = signed_in(&[]).await;
    get_match(&server, "/account_data/m.profile_overrides$")
        .json(json!({ "@s:example.org": { "displayname": "Mum" } }))
        .await;
    get_match(
        &server,
        "/account_data/org.matrix.msc4529.profile_overrides$",
    )
    .times(0)
    .json(json!({}))
    .await;
    put_match(&server, "/account_data/m.profile_overrides$")
        .and(body_json(json!({})))
        .once()
        .json(json!({}))
        .await;

    let view = core.run(clear_override("@s:example.org")).await.unwrap();
    assert_eq!(view.overrides, Vec::<ProfileOverrideView>::new());
}

#[tokio::test]
async fn a_locked_profile_override_document_refuses_a_write() {
    let (server, core) = signed_in(&[]).await;
    get_match(&server, "/account_data/m.profile_overrides$")
        .refuse(404, "M_NOT_FOUND")
        .await;
    get_match(
        &server,
        "/account_data/org.matrix.msc4529.profile_overrides$",
    )
    .json(json!({
        "encrypted": { "iv": "iv", "ciphertext": "sealed", "mac": "mac" }
    }))
    .await;
    put_match(&server, "/account_data/")
        .times(0)
        .json(json!({}))
        .await;

    let refused = core.run(clear_override("@s:example.org")).await;
    assert!(matches!(refused.unwrap_err().code, RpcCode::DocumentLocked));
}

#[tokio::test]
async fn account_data_keeps_its_key_order_through_the_editor() {
    let (server, core) = signed_in(&[]).await;
    let stored = r#"{"zeta":1,"alpha":{"yankee":1,"bravo":2}}"#;
    get_match(&server, "/account_data/org.example.ordered$")
        .with(ResponseTemplate::new(200).set_body_raw(stored, "application/json"))
        .await;
    put_match(&server, "/account_data/org.example.ordered$")
        .and(body_string(stored))
        .once()
        .json(json!({}))
        .await;

    let event_type = "org.example.ordered".to_owned();
    let read = core.run(DataParams { event_type }).await.unwrap().unwrap();
    assert_eq!(serde_json::to_string(&read).unwrap(), stored);

    let edit: SetDataParams = serde_json::from_str(&format!(
        r#"{{"event_type":"org.example.ordered","content":{stored}}}"#
    ))
    .unwrap();
    core.run(edit).await.unwrap();
}

async fn bookmark_core(
    index: ResponseTemplate,
    items: &[(&str, ResponseTemplate)],
) -> (Arc<Core>, MatrixMockServer) {
    let (server, core) = signed_in(&[]).await;
    get_match(&server, "/account_data/pl.chrome.bookmarks.index$")
        .with(index)
        .await;
    for (id, response) in items {
        get_match(&server, format!("/account_data/pl.chrome.bookmark.{id}$"))
            .with(response.clone())
            .await;
    }
    (core, server)
}

#[tokio::test]
async fn bookmarks_fail_when_the_index_cannot_be_read() {
    let down = json!({ "errcode": "M_UNKNOWN", "error": "down" });
    let index = ResponseTemplate::new(500).set_body_json(down);
    let (core, _server) = bookmark_core(index, &[]).await;

    core.run(SubscribeBookmarksParams {}).await.unwrap_err();
}

#[tokio::test]
async fn a_corrupt_bookmark_is_skipped_and_the_rest_are_listed() {
    let index = ResponseTemplate::new(200).set_body_json(json!({ "bookmark_ids": ["a", "b"] }));
    let corrupt = ResponseTemplate::new(200).set_body_json(json!({ "room_id": 5 }));
    let valid = ResponseTemplate::new(200).set_body_json(json!({
        "room_id": "!room:example.org",
        "event_id": "$event",
        "bookmarked_ts": 7,
    }));
    let (core, _server) = bookmark_core(index, &[("a", corrupt), ("b", valid)]).await;

    let listed = core.run(SubscribeBookmarksParams {}).await.unwrap();

    let ids: Vec<_> = listed
        .bookmarks
        .iter()
        .map(|bookmark| bookmark.bookmark_id.as_str())
        .collect();
    assert_eq!(ids, ["b"]);
}

#[tokio::test]
async fn a_legacy_pack_is_copied_verbatim_to_the_stable_type() {
    let room_id = room_id!("!packs:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    let state = format!("/_matrix/client/v3/rooms/{room_id}/state");
    let legacy = json!({ "pack": { "display_name": "Neo", "x.custom": 1 }, "images": {} });
    get(&server, format!("{state}/im.ponies.room_emotes/stickers"))
        .json(&legacy)
        .await;
    put(&server, format!("{state}/m.room.image_pack/stickers"))
        .and(body_json(&legacy))
        .once()
        .json(json!({ "event_id": "$copy" }))
        .await;

    let convert = ConvertLegacyParams {
        room_id: room_id.to_owned(),
        state_keys: vec!["stickers".to_owned()],
    };
    core.run(convert).await.unwrap();
}

#[tokio::test]
async fn a_legacy_pack_keyed_by_a_file_path_is_copied_under_a_generated_key() {
    let room_id = room_id!("!packs:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    let state = format!("/_matrix/client/v3/rooms/{room_id}/state");
    let legacy = json!({ "pack": { "display_name": "Animals" }, "images": {} });
    get_match(&server, format!("^{state}/im.ponies.room_emotes/.+"))
        .json(&legacy)
        .await;
    get(&server, &state).json(json!([])).await;
    put(&server, format!("{state}/m.room.image_pack/Etemp"))
        .and(body_json(&legacy))
        .once()
        .json(json!({ "event_id": "$copy" }))
        .await;

    let convert = ConvertLegacyParams {
        room_id: room_id.to_owned(),
        state_keys: vec![r"E:\temp".to_owned()],
    };
    core.run(convert).await.unwrap();
}

#[tokio::test]
async fn enabling_encryption_sets_the_recommended_key_rotation() {
    let room_id = room_id!("!encrypt:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    server
        .mock_room_send_state()
        .for_type(StateEventType::RoomEncryption)
        .body_matches_partial_json(json!({
            "algorithm": "m.megolm.v1.aes-sha2",
            "rotation_period_ms": 604_800_000,
            "rotation_period_msgs": 100,
        }))
        .ok(event_id!("$encryption"))
        .mock_once()
        .mount()
        .await;

    let room_id = room_id.to_owned();
    core.run(EnableEncryptionParams { room_id }).await.unwrap();
}

#[tokio::test]
async fn a_written_state_event_is_read_back_until_sync_delivers_it() {
    let room_id = room_id!("!written:example.org");
    let event_type = "m.room.topic";
    let (server, core) = signed_in(&[room_id]).await;
    server
        .mock_room_send_state()
        .ok(event_id!("$topic"))
        .mount()
        .await;

    let session = core.signed_in().unwrap();
    session.watch_room_state();
    let write = SendEventParams {
        room_id: room_id.to_owned(),
        event_type: event_type.to_owned(),
        state_key: String::new(),
        content: json!({ "topic": "ours" }),
    };
    core.run(write).await.unwrap();
    assert_eq!(
        read_state(&core, room_id, event_type).await,
        Some(json!({ "topic": "ours" }))
    );

    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            session.client(),
            JoinedRoomBuilder::new(room_id).add_state_event(factory.room_topic("theirs")),
        )
        .await;
    let synced = read_state(&core, room_id, event_type).await.unwrap();
    assert_eq!(synced["topic"], "theirs");
}

#[tokio::test]
async fn warmed_rooms_join_the_subscription_set_up_to_a_cap() {
    let open_room_id = room_id!("!open:example.org");
    let unknown = room_id!("!unknown:example.org").to_owned();
    let warm_ids = (0..=MAX_WARM_ROOMS)
        .map(|index| OwnedRoomId::try_from(format!("!warm{index}:example.org")).unwrap())
        .collect::<Vec<_>>();
    let mut rooms: Vec<&RoomId> = warm_ids.iter().map(AsRef::as_ref).collect();
    rooms.insert(0, open_room_id);
    let (_server, core) = signed_in(&rooms).await;

    subscribe(&core, open_room_id, TimelineFocusView::Live).await;
    for room_id in [&unknown].into_iter().chain(&warm_ids) {
        let room_ids = vec![room_id.clone()];
        core.run(WarmRoomsParams { room_ids }).await.unwrap();
    }

    let session = core.signed_in().unwrap();
    let subscribed = session.state().subscriptions.rooms.lock().await.clone();
    assert!(subscribed.contains(open_room_id));
    assert!(!subscribed.contains(&unknown));
    assert!(!subscribed.contains(&warm_ids[0]));
    assert!(
        warm_ids[1..]
            .iter()
            .all(|room_id| subscribed.contains(room_id))
    );
    assert_eq!(subscribed.len(), MAX_WARM_ROOMS + 1);
}

#[tokio::test]
async fn bridge_state_synced_after_an_encrypted_room_opens_reaches_its_timeline() {
    let room_id = room_id!("!late-bridge:example.org");
    let factory = EventFactory::new().sender(user_id!("@bot:example.org"));
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    server
        .mock_room_state_encryption()
        .encrypted()
        .mount()
        .await;
    let room = JoinedRoomBuilder::new(room_id).add_state_event(factory.room_encryption());
    server.sync_room(&client, room).await;

    let core = core_for(&server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.watch_room_state();
    let subscription = subscribe(&core, room_id, TimelineFocusView::Live).await;
    let bridged = || {
        let state = session.state();
        let subscriptions = state.subscriptions.open.lock();
        let overlay = subscriptions[&subscription].overlay.clone().unwrap();
        overlay.lock().is_bridged()
    };
    assert!(!bridged());

    let bridge = raw(&json!({
        "type": "m.bridge", "state_key": "irc", "event_id": "$bridge",
        "sender": "@bot:example.org", "origin_server_ts": 1, "content": {"protocol": {"id": "irc"}}
    }));
    let room = JoinedRoomBuilder::new(room_id).add_state_event(bridge);
    server.sync_room(&client, room).await;

    assert!(bridged());
}

#[tokio::test]
async fn an_opened_room_stays_subscribed_after_another_room_opens() {
    let first_room_id = room_id!("!first-open:example.org");
    let second_room_id = room_id!("!second-open:example.org");
    let (_server, core) = signed_in(&[first_room_id, second_room_id]).await;

    let subscription = subscribe(&core, first_room_id, TimelineFocusView::Live).await;
    core.run(UnsubscribeParams { subscription }).await.unwrap();
    subscribe(&core, second_room_id, TimelineFocusView::Live).await;

    let session = core.signed_in().unwrap();
    let subscribed = session.state().subscriptions.rooms.lock().await.clone();
    assert!(subscribed.contains(first_room_id));
    assert!(subscribed.contains(second_room_id));
}

#[tokio::test]
async fn timeline_subscriptions_remain_active_until_each_is_unsubscribed() {
    let first_room_id = room_id!("!first:example.org");
    let second_room_id = room_id!("!second:example.org");
    let (_server, core) = signed_in(&[first_room_id, second_room_id]).await;
    let session = core.signed_in().unwrap();
    let state = session.state();

    let first = subscribe(&core, first_room_id, TimelineFocusView::Live).await;
    let second = subscribe(&core, second_room_id, TimelineFocusView::Live).await;
    assert!(state.subscriptions.open.lock().contains_key(&first));
    assert!(state.subscriptions.open.lock().contains_key(&second));

    let subscription = first;
    core.run(UnsubscribeParams { subscription }).await.unwrap();
    assert!(!state.subscriptions.open.lock().contains_key(&first));
    assert!(state.subscriptions.open.lock().contains_key(&second));
    assert!(state.timelines.rooms.lock().contains_key(first_room_id));

    let subscription = second;
    core.run(UnsubscribeParams { subscription }).await.unwrap();
    assert!(state.subscriptions.open.lock().is_empty());
}

#[tokio::test]
async fn live_timeline_reports_its_back_pagination_status() {
    let room_id = room_id!("!pagination-status:example.org");
    let (server, client) = joined(&[room_id]).await;
    let (core, mut events) = signed_in_core(&server, client).await;

    let subscribed = subscribe(&core, room_id, TimelineFocusView::Live).await;

    let status = next_event(&mut events, |event| match event {
        CoreEvent::TimelinePagination {
            subscription,
            loading,
            reached_start,
        } => Some((subscription, loading, reached_start)),
        _ => None,
    })
    .await;
    assert_eq!(status, (subscribed, false, false));
}

#[tokio::test]
async fn concurrent_first_access_returns_one_live_timeline() {
    let room_id = room_id!("!race:example.org").to_owned();
    let (_server, core) = signed_in(&[&room_id]).await;
    let session = core.signed_in().unwrap();

    let (first, second) = tokio::join!(
        session.live_timeline(&room_id, false),
        session.live_timeline(&room_id, false)
    );
    assert!(Arc::ptr_eq(&first.unwrap(), &second.unwrap()));
}

#[tokio::test]
async fn one_off_timeline_reads_leave_the_cache_alone() {
    let room_id = room_id!("!once:example.org").to_owned();
    let (_server, core) = signed_in(&[&room_id]).await;
    let session = core.signed_in().unwrap();

    session.timeline(&room_id).await.unwrap();
    assert!(
        session
            .state()
            .timelines
            .rooms
            .lock()
            .get(&room_id)
            .is_none()
    );
}

#[tokio::test]
async fn inactive_timelines_use_least_recently_used_eviction() {
    let room_ids =
        [1, 2, 3, 4, 5].map(|n| OwnedRoomId::try_from(format!("!room{n}:example.org")).unwrap());
    let (_server, core) = signed_in(&room_ids.each_ref().map(AsRef::as_ref)).await;
    let session = core.signed_in().unwrap();

    for room_id in &room_ids[..4] {
        session.live_timeline(room_id, false).await.unwrap();
    }
    session.live_timeline(&room_ids[0], false).await.unwrap();
    session.live_timeline(&room_ids[4], false).await.unwrap();

    let timelines = session.state().timelines.rooms.lock();
    assert_eq!(timelines.len(), 4);
    assert!(timelines.contains_key(&room_ids[0]));
    assert!(!timelines.contains_key(&room_ids[1]));
}

#[tokio::test]
async fn a_sticker_reaches_the_server_as_an_m_sticker_event() {
    let room_id = room_id!("!cleared:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    server
        .mock_room_send()
        .ok(event_id!("$sticker"))
        .mount()
        .await;
    subscribe(&core, room_id, TimelineFocusView::Live).await;

    let sticker: SendStickerParams = serde_json::from_value(json!({
        "room_id": room_id, "url": "mxc://example.org/blob", "body": "blobwave",
    }))
    .unwrap();
    core.run(sticker).await.unwrap();

    let sent = sent(&server, "/send/m.sticker/").await;
    assert_eq!(sent["url"], "mxc://example.org/blob");
    assert_eq!(sent["body"], "blobwave");
}

fn attachment_bytes(bytes: &[u8]) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(&u64::try_from(bytes.len()).unwrap().to_le_bytes());
    body.extend_from_slice(&[0; 16]);
    body.extend_from_slice(bytes);
    body
}

/// Lets the server take uploads of up to `limit` bytes and the messages that carry them.
async fn accept_media(server: &MatrixMockServer, limit: UInt) {
    server
        .mock_authenticated_media_config()
        .ok(limit)
        .mount()
        .await;
    server
        .mock_upload()
        .ok(mxc_uri!("mxc://example.org/uploaded"))
        .mount()
        .await;
    server.mock_room_send().ok(event_id!("$sent")).mount().await;
}

async fn send_media_reply(core: &Arc<Core>, room_id: &RoomId, kind: &str, outgoing: &Value) {
    let session = core.signed_in().unwrap();
    let params = |mut params: Value| {
        params["room_id"] = json!(room_id);
        let outgoing = outgoing.as_object().unwrap().clone();
        params.as_object_mut().unwrap().extend(outgoing);
        params
    };
    let picture = json!({"filename": "picture.png", "mime": "image/png"});
    let bytes = attachment_bytes(&[1, 2, 3]);

    match kind {
        "attachment" => {
            let request = serde_json::from_value(params(picture)).unwrap();
            Box::pin(session.send_attachment(request, bytes))
                .await
                .unwrap();
        }
        "gallery" => {
            let gallery = params(json!({"attachments": [picture, picture]}));
            let request = serde_json::from_value(gallery).unwrap();
            session
                .send_gallery(request, bytes.repeat(2))
                .await
                .unwrap();
        }
        "gif" => {
            let gif = params(json!({
                "url": "mxc://example.org/gif", "body": "cat.gif", "mimetype": "image/gif",
            }));
            let gif: SendGifParams = serde_json::from_value(gif).unwrap();
            core.run(gif).await.unwrap();
        }
        "location" => {
            let location = params(json!({"body": "here", "geo_uri": "geo:48,2"}));
            let location: SendLocationParams = serde_json::from_value(location).unwrap();
            core.run(location).await.unwrap();
        }
        _ => unreachable!(),
    }
}

#[rstest]
#[case::attachment("attachment", false, false)]
#[case::silent_attachment("attachment", true, false)]
#[case::silent_attachment_with_a_mention("attachment", true, true)]
#[case::gallery("gallery", false, false)]
#[case::silent_gallery("gallery", true, false)]
#[case::silent_gallery_with_a_mention("gallery", true, true)]
#[case::gif("gif", false, false)]
#[case::silent_gif("gif", true, false)]
#[case::location("location", false, false)]
#[case::silent_location("location", true, false)]
#[tokio::test]
async fn media_replies_preserve_silent_mentions_on_the_wire(
    #[case] kind: &str,
    #[case] silent_reply: bool,
    #[case] explicit_mention: bool,
) {
    let room_id = room_id!("!silent-media:example.org");
    let sender = user_id!("@ana:example.org");
    let mentioned = user_id!("@bea:example.org");
    let factory = EventFactory::new().room(room_id).sender(sender);
    let target = factory.text_msg("original").event_id(event_id!("$target"));
    let (server, room) = synced(JoinedRoomBuilder::new(room_id).add_timeline_event(target)).await;
    accept_media(&server, UInt::MAX).await;
    let core = core_for(&server, room.client()).await;
    subscribe(&core, room_id, TimelineFocusView::Live).await;

    let mut outgoing = json!({
        "in_reply_to": "$target", "silent_reply": silent_reply,
        "persona": {"id": "kris", "display_name": "Kris"},
    });
    if explicit_mention {
        outgoing["mentions"] = json!([mentioned]);
    }
    Box::pin(send_media_reply(&core, room_id, kind, &outgoing)).await;

    let sent = sent(&server, "/send/m.room.message/").await;
    assert_eq!(sent["m.relates_to"]["m.in_reply_to"]["event_id"], "$target");
    assert_eq!(sent[PER_MESSAGE_PROFILE]["id"], "kris");
    let expected = if explicit_mention {
        json!({ "user_ids": [mentioned] })
    } else if silent_reply {
        json!({})
    } else {
        json!({ "user_ids": [sender] })
    };
    assert_eq!(sent["m.mentions"], expected);
}

#[tokio::test]
async fn media_config_is_cached_per_account_and_supports_legacy_servers() {
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
    for (version, upload_size) in [("v1.11", 500_000_000), ("v1.1", 10_000_000)] {
        let server = MatrixMockServer::new().await;
        let client = server.client_builder().no_server_versions().build().await;
        server
            .mock_versions()
            .with_versions(vec![version])
            .ok()
            .mount()
            .await;
        let limit = upload_size.try_into().unwrap();
        let config = if version == "v1.11" {
            server.mock_authenticated_media_config().ok(limit)
        } else {
            server.mock_media_config().ok(limit)
        };
        config.expect(1).mount().await;
        let sync_service = Arc::new(SyncService::builder(client.clone()).build().await.unwrap());
        set_session(
            &core,
            Some(Session {
                account_id: version.to_owned(),
                client,
                sync_service,
                homeserver: server.server().uri(),
                state: Arc::default(),
            }),
        );
        for _ in 0..2 {
            let response = core.run(MediaConfigParams {}).await.unwrap();
            assert_eq!(response.upload_size, Some(upload_size));
        }
    }
}

#[rstest]
#[case::over_a_tiny_limit(uint!(2), 3, false)]
#[case::past_100_mib(uint!(209_715_200), 100 * 1024 * 1024 + 1, true)]
#[tokio::test]
async fn attachments_use_the_server_upload_limit_instead_of_100_mib(
    #[case] upload_size: UInt,
    #[case] file_size: usize,
    #[case] accepted: bool,
) {
    let room_id = room_id!("!upload-limit:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    let session = core.signed_in().unwrap();
    session.client().send_queue().set_enabled(false).await;
    server
        .mock_authenticated_media_config()
        .ok(upload_size)
        .expect(1)
        .mount()
        .await;

    let request = serde_json::from_value(json!({
        "room_id": room_id,
        "filename": "large.bin",
        "mime": "application/octet-stream",
    }))
    .unwrap();
    let bytes = attachment_bytes(&vec![0; file_size]);
    let result = Box::pin(session.send_attachment(request, bytes)).await;
    if accepted {
        result.unwrap();
    } else {
        assert!(matches!(result.unwrap_err().code, RpcCode::InvalidMedia));
    }
}

#[tokio::test]
async fn a_gallery_mixing_a_picture_and_a_pdf_sends_each_as_its_own_itemtype() {
    let room_id = room_id!("!send-gallery:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    accept_media(&server, uint!(4)).await;

    let gallery = json!({
        "room_id": room_id,
        "attachments": [
            {"filename": "beach.png", "mime": "image/png", "spoiler": true, "alt": "A windy beach"},
            {"filename": "report.pdf", "mime": "application/pdf"},
        ],
    });
    let bytes = [
        attachment_bytes(&[1, 2, 3]),
        attachment_bytes(&[4, 5, 6, 7]),
    ];
    let session = core.signed_in().unwrap();
    session
        .send_gallery(serde_json::from_value(gallery).unwrap(), bytes.concat())
        .await
        .unwrap();

    let sent = sent(&server, "/send/m.room.message/").await;
    let [picture, pdf] = [&sent["itemtypes"][0], &sent["itemtypes"][1]];

    assert_eq!(picture["itemtype"], "m.image");
    assert_eq!(picture[view::SPOILER_PROPERTY], true);
    assert!(pdf.get(view::SPOILER_PROPERTY).is_none());
    assert_eq!(
        sent["org.matrix.msc4581.media_annotations"],
        json!({"mxc://example.org/uploaded": {
            "org.matrix.msc4581.alt": {"m.text": [{"body": "A windy beach"}]}
        }})
    );
    assert_eq!(pdf["itemtype"], "m.file");
    assert_eq!(pdf["body"], "report.pdf");
    assert_eq!(pdf["info"]["mimetype"], "application/pdf");
    assert_eq!(pdf["info"]["size"], 4);
    assert_eq!(pdf["url"], "mxc://example.org/uploaded");
}

#[rstest]
#[tokio::test]
async fn videos_and_galleries_upload_their_thumbnails(#[values(false, true)] gallery: bool) {
    let room_id = room_id!("!video:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    accept_media(&server, uint!(4)).await;
    let session = core.signed_in().unwrap();
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&2_u64.to_le_bytes());
    bytes.extend_from_slice(&3_u64.to_le_bytes());
    bytes.extend_from_slice(&800_u32.to_le_bytes());
    bytes.extend_from_slice(&450_u32.to_le_bytes());
    bytes.extend_from_slice(&[1, 2, 255, 216, 255]);
    let mut request = json!({"filename": "video.mp4", "mime": "video/mp4"});
    if gallery {
        request = json!({"attachments": [request, request]});
    }
    request["room_id"] = json!(room_id);
    if gallery {
        session
            .send_gallery(serde_json::from_value(request).unwrap(), bytes.repeat(2))
            .await
            .unwrap();
    } else {
        Box::pin(session.send_attachment(serde_json::from_value(request).unwrap(), bytes))
            .await
            .unwrap();
    }

    let sent = sent(&server, "/send/m.room.message/").await;
    let items = if gallery {
        sent["itemtypes"].as_array().unwrap().clone()
    } else {
        vec![sent]
    };
    for item in items {
        assert_eq!(item["info"]["thumbnail_url"], "mxc://example.org/uploaded");
        assert_eq!(
            item["info"]["thumbnail_info"],
            json!({"w": 800, "h": 450, "size": 3, "mimetype": "image/jpeg"})
        );
    }
    assert!(
        requests(&server)
            .await
            .iter()
            .any(|request| request.body == [255, 216, 255])
    );
}

const SILENT_CLIP: &[u8] = include_bytes!("../../sable-model/tests/fixtures/clips/silent.mp4");
const SOUND_CLIP: &[u8] = include_bytes!("../../sable-model/tests/fixtures/clips/sound.mp4");

#[rstest]
#[case::silent(SILENT_CLIP, None, true)]
#[case::with_sound(SOUND_CLIP, None, false)]
#[case::silent_sent_as_a_video(SILENT_CLIP, Some(false), false)]
#[case::with_sound_sent_as_a_gif(SOUND_CLIP, Some(true), true)]
#[tokio::test]
async fn a_silent_clip_is_sent_as_a_gif_unless_the_sender_chose(
    #[case] clip: &[u8],
    #[case] choice: Option<bool>,
    #[case] gif: bool,
) {
    let room_id = room_id!("!clip:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    accept_media(&server, uint!(1_000_000)).await;
    let session = core.signed_in().unwrap();
    let request = serde_json::from_value(json!({
        "room_id": room_id, "filename": "clip.mp4", "mime": "video/mp4",
        "info": {"duration_ms": 300, "width": 16, "height": 16, "gif": choice},
    }))
    .unwrap();
    Box::pin(session.send_attachment(request, attachment_bytes(clip)))
        .await
        .unwrap();
    let sent = sent(&server, "/send/m.room.message/").await;

    assert_eq!(sent["msgtype"], "m.video");
    assert_eq!(sent["info"]["duration"], 300);
    for flag in [
        "fi.mau.gif",
        "fi.mau.loop",
        "fi.mau.autoplay",
        "fi.mau.hide_controls",
        "fi.mau.no_audio",
    ] {
        assert_eq!(sent["info"].get(flag) == Some(&json!(true)), gif, "{flag}");
    }
}

fn one_and_two(factory: &EventFactory) -> [Raw<AnySyncTimelineEvent>; 2] {
    [("one", event_id!("$one")), ("two", event_id!("$two"))]
        .map(|(body, id)| factory.text_msg(body).event_id(id).into_raw())
}

fn read_up_to(
    factory: &EventFactory,
    event_id: &EventId,
    me: &UserId,
) -> EventBuilder<ReceiptEventContent> {
    factory
        .read_receipts()
        .add(event_id, me, ReceiptType::Read, ReceiptThread::Unthreaded)
        .into_event()
}

fn server_counts(notifications: u32, highlights: u32) -> Value {
    json!({ "notification_count": notifications, "highlight_count": highlights })
}

#[tokio::test]
async fn a_room_read_elsewhere_reports_the_server_unread_count() {
    let room_id = room_id!("!read-elsewhere:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_bulk(one_and_two(&factory))
            .set_unread_notifications_count(server_counts(0, 0)),
    )
    .await;

    let item = RoomListItem::from(room);
    let summary = room_row(&item, &HashMap::new());

    assert_eq!(item.num_unread_messages(), 2);
    assert_eq!(summary.unread, 0);
    assert_eq!(summary.highlight, 0);
}

#[tokio::test]
async fn a_count_truncated_by_the_local_cache_falls_back_to_the_server_count() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!truncated:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let room = JoinedRoomBuilder::new(room_id)
        .add_timeline_bulk(one_and_two(&factory))
        .add_receipt(read_up_to(&factory, event_id!("$one"), me))
        .set_unread_notifications_count(server_counts(9, 2));
    let item = RoomListItem::from(server.sync_room(&client, room).await);
    let latest = Some(event_id!("$two"));

    assert_eq!(item.num_unread_messages(), 1);
    assert_eq!(room_view::unread_counts(&item, latest, false), (9, 2));
    assert_eq!(room_view::notifying_count(&item, latest, false), 9);
}

#[tokio::test]
async fn a_server_that_pushes_every_encrypted_event_does_not_count_them_as_unread() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!pushes-everything:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.room_encryption())
        .add_timeline_bulk(one_and_two(&factory))
        .add_receipt(read_up_to(&factory, event_id!("$one"), me))
        .set_unread_notifications_count(server_counts(9, 0));
    let item = RoomListItem::from(server.sync_room(&client, room).await);
    let latest = Some(event_id!("$two"));

    assert!(item.encryption_state().is_encrypted());
    assert_eq!(room_view::unread_counts(&item, latest, false), (9, 0));
    assert_eq!(room_view::unread_counts(&item, latest, true), (1, 0));
    assert_eq!(
        room_view::notifying_count(&item, latest, true),
        u32::try_from(item.num_unread_notifications()).unwrap()
    );
    assert_eq!(room_view::notifying_count(&item, latest, false), 9);
}

#[tokio::test]
async fn unread_reply_counts_persist_until_read() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!old-mentions:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let mention = |event_id| {
        factory
            .text_msg("hey")
            .reply_to(event_id!("$original"))
            .mentions(Mentions::with_user_ids([me.to_owned()]))
            .event_id(event_id)
            .into_raw()
    };
    let joined = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.member(me))
        .add_state_event(factory.power_levels())
        .add_timeline_bulk([mention(event_id!("$one")), mention(event_id!("$two"))])
        .add_receipt(read_up_to(&factory, event_id!("$uncached"), me))
        .set_unread_notifications_count(server_counts(2, 2));
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(factory.push_rules(Ruleset::server_default(me)));
            builder.add_joined_room(joined);
        })
        .await;
    let item = RoomListItem::from(client.get_room(room_id).unwrap());
    let latest = Some(event_id!("$two"));

    assert_eq!(room_view::unread_counts(&item, latest, false), (2, 2));

    let update =
        JoinedRoomBuilder::new(room_id).set_unread_notifications_count(server_counts(0, 0));
    server.sync_room(&client, update).await;

    assert_eq!(item.num_unread_mentions(), 2);
    assert_eq!(room_view::unread_counts(&item, latest, false), (2, 2));

    let update = JoinedRoomBuilder::new(room_id)
        .add_receipt(read_up_to(&factory, event_id!("$two"), me))
        .set_unread_notifications_count(server_counts(2, 2));
    server.sync_room(&client, update).await;

    assert_eq!(room_view::unread_counts(&item, latest, false), (0, 0));
}

#[tokio::test]
async fn a_receipt_on_the_latest_event_clears_a_stale_server_count() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!caught-up:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let room = JoinedRoomBuilder::new(room_id)
        .add_timeline_bulk(one_and_two(&factory))
        .add_receipt(read_up_to(&factory, event_id!("$two"), me))
        .set_unread_notifications_count(server_counts(9, 2));
    let item = RoomListItem::from(server.sync_room(&client, room).await);

    assert_eq!(
        room_view::unread_counts(&item, Some(event_id!("$two")), false),
        (0, 0)
    );
}

/// Alice joins a call, which the timeline does not show.
fn call_membership(timestamp: u64) -> Raw<AnySyncTimelineEvent> {
    raw(&json!({
        "type": "m.rtc.member", "event_id": "$call", "sender": "@alice:example.org",
        "origin_server_ts": timestamp, "content": {},
        "state_key": "@alice:example.org_DEVICE", "unsigned": {},
    }))
}

#[tokio::test]
async fn a_receipt_on_a_hidden_event_past_the_latest_one_clears_a_stale_server_count() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!hidden-tail-read:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let room = JoinedRoomBuilder::new(room_id)
        .add_timeline_bulk(one_and_two(&factory))
        .add_timeline_event(call_membership(3))
        .add_receipt(read_up_to(&factory, event_id!("$call"), me))
        .set_unread_notifications_count(server_counts(9, 2));
    let item = RoomListItem::from(server.sync_room(&client, room).await);
    let latest = Some(event_id!("$two"));

    assert_eq!(room_view::unread_counts(&item, latest, false), (0, 0));
    assert_eq!(room_view::notifying_count(&item, latest, false), 0);
}

async fn shown_poll(room: &Room) -> PollView {
    views(room, false)
        .await
        .into_iter()
        .find_map(|view| match view.content {
            TimelineItemContentView::Poll { poll } => Some(poll),
            _ => None,
        })
        .expect("a poll on the timeline")
}

/// The factory's poll is undisclosed, which is ruma's default for an absent
/// `kind`, so a disclosed poll has to be built here.
fn poll_content(
    question: &str,
    answers: &[&str],
    undisclosed: bool,
) -> UnstablePollStartEventContent {
    let answers: Vec<String> = answers.iter().map(|text| (*text).to_owned()).collect();
    let mut content = crate::polls::start(question, &answers, undisclosed, 1).unwrap();
    content.text = None;
    content.into()
}

#[tokio::test]
async fn a_poll_carries_its_tally_and_the_answer_this_account_picked() {
    let (server, client) = joined(&[]).await;
    let room_id = room_id!("!poll:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let start = event_id!("$poll");
    let poll = factory
        .event(poll_content("lunch?", &["ramen", "curry"], false))
        .event_id(start);
    let mine = factory
        .poll_response(vec!["1"], start)
        .sender(client.user_id().unwrap())
        .event_id(event_id!("$mine"));
    let theirs = factory
        .poll_response(vec!["0"], start)
        .event_id(event_id!("$theirs"));
    let room = JoinedRoomBuilder::new(room_id)
        .add_timeline_event(poll)
        .add_timeline_event(mine)
        .add_timeline_event(theirs);
    let room = server.sync_room(&client, room).await;

    let poll = shown_poll(&room).await;

    assert_eq!(poll.question, "lunch?");
    assert_eq!(poll.max_selections, 1);
    assert!(!poll.undisclosed);
    assert_eq!(poll.ended_at, None);
    let answers: Vec<_> = poll
        .answers
        .iter()
        .map(|answer| (answer.text.as_str(), answer.votes, answer.selected))
        .collect();
    assert_eq!(
        answers,
        [("ramen", Some(1), false), ("curry", Some(1), true)]
    );
}

#[tokio::test]
async fn a_poll_that_repeats_an_answer_id_lists_it_once() {
    let room_id = room_id!("!poll-repeat:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let answers = UnstablePollAnswers::try_from(vec![
        UnstablePollAnswer::new("0", "ramen"),
        UnstablePollAnswer::new("0", "curry"),
        UnstablePollAnswer::new("1", "soup"),
    ])
    .expect("three answers are within the limits");
    let start = UnstablePollStartContentBlock::new("lunch?", answers);
    let content: UnstablePollStartEventContent =
        NewUnstablePollStartEventContent::new(start).into();
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.event(content).event_id(event_id!("$repeat"))),
    )
    .await;

    let poll = shown_poll(&room).await;
    let ids: Vec<_> = poll
        .answers
        .iter()
        .map(|answer| answer.id.as_str())
        .collect();
    assert_eq!(ids, ["0", "1"]);
}

/// A room where Alice started the poll "$poll" and picked its first answer.
async fn answered_poll(
    room_id: &RoomId,
    content: UnstablePollStartEventContent,
) -> (MatrixMockServer, Room) {
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let start = event_id!("$poll");
    let poll = factory.event(content).event_id(start);
    let vote = factory
        .poll_response(vec!["0"], start)
        .event_id(event_id!("$vote"));
    synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(poll)
            .add_timeline_event(vote),
    )
    .await
}

#[tokio::test]
async fn an_undisclosed_poll_withholds_its_tally_until_it_closes() {
    let room_id = room_id!("!undisclosed:example.org");
    let content = poll_content("lunch?", &["ramen"], true);
    let (server, room) = answered_poll(room_id, content).await;

    let open = shown_poll(&room).await;

    assert!(open.undisclosed);
    assert_eq!(open.answers.first().map(|answer| answer.votes), Some(None));

    let end = EventFactory::new()
        .room(room_id)
        .sender(User::Alice)
        .server_ts(2)
        .poll_end("closed", event_id!("$poll"))
        .event_id(event_id!("$end"));
    server
        .sync_room(
            &room.client(),
            JoinedRoomBuilder::new(room_id).add_timeline_event(end),
        )
        .await;

    let closed = shown_poll(&room).await;

    assert!(closed.ended_at.is_some());
    assert_eq!(
        closed.answers.first().map(|answer| answer.votes),
        Some(Some(1))
    );
}

#[tokio::test]
async fn a_poll_kind_we_do_not_recognise_withholds_its_tally() {
    let mut content = poll_content("lunch?", &["ramen"], false);
    if let UnstablePollStartEventContent::New(new) = &mut content {
        new.poll_start.kind = PollKind::from("org.example.secret");
    }
    let (_server, room) = answered_poll(room_id!("!custom:example.org"), content).await;

    let poll = shown_poll(&room).await;

    assert!(poll.undisclosed);
    assert_eq!(poll.answers.first().map(|answer| answer.votes), Some(None));
}

#[tokio::test]
async fn live_location_beacons_reach_the_view_as_updated_coordinates() {
    let room_id = room_id!("!live-location:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let timestamp = MilliSecondsSinceUnixEpoch::now();
    let share_event_id = event_id!("$share");
    let position_event_id = event_id!("$position");
    let share = factory
        .beacon_info(
            Some("Walk".to_owned()),
            Duration::from_mins(1),
            true,
            Some(timestamp),
        )
        .state_key(User::Alice)
        .event_id(share_event_id);
    let position = factory
        .beacon(share_event_id.to_owned(), 48.8, 2.3, 10, Some(timestamp))
        .event_id(position_event_id);
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(share)
            .add_timeline_event(position),
    )
    .await;
    let views = views(&room, false).await;
    assert!(
        !views
            .iter()
            .any(|view| view.event_id.as_deref() == Some(position_event_id))
    );
    let location = find_view(views, share_event_id);
    let json = serde_json::to_value(&location.content).unwrap();
    assert_eq!(json["kind"], "live_location");
    assert_eq!(json["latitude"], 48.8);
    assert_eq!(json["longitude"], 2.3);
    assert_eq!(json["live"], true);
    assert_eq!(json["updated_at"], u64::from(timestamp.get()));
}

#[tokio::test]
async fn an_edited_gallery_shows_the_spoiler_the_edit_added() {
    let room_id = room_id!("!gallery-edit:example.org");
    let item = json!({
        "itemtype": "m.image",
        "body": "beach.jpg",
        "url": "mxc://example.org/beach",
        "info": { "mimetype": "image/jpeg" }
    });
    let mut hidden = item.clone();
    hidden["page.codeberg.everypizza.msc4193.spoiler"] = true.into();
    hidden["page.codeberg.everypizza.msc4193.spoiler.reason"] = "sunburn".into();
    let gallery =
        |item: &Value| json!({ "msgtype": "dm.filament.gallery", "body": "", "itemtypes": [item] });
    let mut edit = gallery(&item);
    edit["m.new_content"] = gallery(&hidden);
    edit["m.relates_to"] = json!({ "rel_type": "m.replace", "event_id": "$gallery" });
    let alice = User::Alice.as_str();
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(raw(&message("$gallery", alice, 1, gallery(&item))))
            .add_timeline_event(raw(&message("$edit", alice, 1, edit))),
    )
    .await;

    let items = views(&room, false)
        .await
        .into_iter()
        .find_map(|view| match view.content {
            TimelineItemContentView::Gallery { items, .. } => Some(items),
            _ => None,
        })
        .expect("a gallery on the timeline");

    assert_eq!(
        serde_json::to_value(&items).unwrap()[0]["spoiler"],
        "sunburn"
    );
}

/// The overlay decides which rows a ban removes from this flag on the ban's own row.
#[tokio::test]
async fn a_ban_row_says_whether_it_removes_the_members_events() {
    let member = |event_id: &str, user: &str, membership: &str, redact_events: bool| {
        raw(&json!({
            "type": "m.room.member",
            "event_id": event_id,
            "sender": "@mod:example.org",
            "state_key": user,
            "origin_server_ts": 1,
            "content": {
                "membership": membership,
                "org.matrix.msc4293.redact_events": redact_events,
            },
        }))
    };
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id!("!bans:example.org"))
            .add_timeline_event(member("$removing", "@spam:example.org", "ban", true))
            // A kick that comes without the content it replaced.
            .add_timeline_event(member("$kick", "@noise:example.org", "leave", true))
            .add_timeline_event(member("$plain", "@other:example.org", "ban", false))
            .add_timeline_event(member("$join", "@new:example.org", "join", true)),
    )
    .await;

    let flags: Vec<_> = views(&room, false)
        .await
        .into_iter()
        .filter_map(|item| match item.content {
            TimelineItemContentView::Membership { removes_events, .. } => Some(removes_events),
            _ => None,
        })
        .collect();

    assert_eq!(flags, [true, true, false, false]);
}

/// The UI branches on these variants, so the mapping is a contract.
async fn room_command_error(response: ResponseTemplate) -> RpcError {
    let (server, room) = synced(JoinedRoomBuilder::new(room_id!("!errors:example.org"))).await;
    server
        .mock_room_send_state()
        .respond_with(response)
        .mount()
        .await;

    let (core, _events) = Core::new("errors", Box::new(MemorySessionStore::default()));
    let error = room.set_room_topic("nope").await.unwrap_err();
    core.rpc_error("set_room_topic", &error)
}

#[tokio::test]
async fn a_forbidden_room_write_is_reported_as_denied() {
    let error = room_command_error(ResponseTemplate::new(403).set_body_json(json!({
        "errcode": "M_FORBIDDEN",
        "error": "You don't have permission",
    })))
    .await;

    assert!(matches!(error.code, RpcCode::Denied), "{error:?}");
}

#[tokio::test]
async fn a_rate_limited_room_write_carries_the_delay_in_milliseconds() {
    let error = room_command_error(ResponseTemplate::new(429).set_body_json(json!({
        "errcode": "M_LIMIT_EXCEEDED",
        "error": "Too many requests",
        "retry_after_ms": 5000,
    })))
    .await;

    assert!(
        matches!(
            error.code,
            RpcCode::RateLimited {
                retry_after_ms: Some(5000)
            }
        ),
        "{error:?}"
    );
}

#[tokio::test]
async fn an_unavailable_homeserver_is_retryable_rather_than_a_logged_failure() {
    let error = room_command_error(ResponseTemplate::new(500)).await;

    assert!(matches!(error.code, RpcCode::Unavailable), "{error:?}");
}

#[rstest]
#[tokio::test]
async fn invisible_member_names_use_the_user_id(
    #[values(
        "\u{200b}",
        "\u{2800}",
        " \u{061c}\u{034f}\u{feff} ",
        "\u{3164}",
        "\u{2060}\u{2066}\u{2069}",
        "\u{fe0f}\u{e0100}",
        "\u{0085}"
    )]
    name: &str,
) {
    let (server, client) = joined(&[]).await;
    let room_id = room_id!("!names:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let builder = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.member(User::Alice).display_name(name))
        .add_state_event(factory.member(client.user_id().unwrap()))
        .add_timeline_event(factory.text_msg("hello").event_id(event_id!("$hidden")));
    let room = server.sync_room(&client, builder).await;
    let member = room
        .get_member_no_sync(User::Alice.into())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        view::member_view(&member, &Nicknames::default()).display_name,
        None
    );

    assert_eq!(sender_names(&live(&room).await).await, vec![None]);
}

#[tokio::test]
async fn fetching_members_names_a_bridge_ghost_the_sync_never_shipped() {
    let room_id = room_id!("!bridged:example.org");
    let ghost = user_id!("@whatsapp_33612345678:example.org");
    let factory = EventFactory::new().room(room_id).sender(ghost);
    let (server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.text_msg("salut").event_id(event_id!("$ghost"))),
    )
    .await;

    let timeline = Arc::new(live(&room).await);
    let (_, mut stream) = timeline.subscribe().await;
    assert_eq!(sender_names(&timeline).await, vec![None]);

    let members = EventFactory::new().room(room_id);
    server
        .mock_get_members()
        .ok(vec![members.member(ghost).display_name("Marie").into_raw()])
        .mock_once()
        .mount()
        .await;

    crate::timelines::fill_sender_profiles(&room, &timeline);

    let named = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            stream.next().await.expect("open timeline stream");
            if let [Some(name)] = sender_names(&timeline).await.as_slice() {
                break name.clone();
            }
        }
    })
    .await
    .expect("sender profile resolves once the members land");

    assert_eq!(named, "Marie");
}

async fn dispatch_mark_read(
    server: &MatrixMockServer,
    client: Client,
    room_id: &RoomId,
    event_id: Option<&EventId>,
    private_receipt: bool,
    fully_read: bool,
) {
    let core = core_for(server, client).await;
    core.settings
        .private_receipts
        .store(private_receipt, Ordering::Relaxed);

    let mark: MarkReadParams = serde_json::from_value(json!({
        "room_id": room_id, "event_id": event_id, "fully_read": fully_read,
    }))
    .unwrap();
    core.run(mark).await.unwrap();
}

/// The path and body of a request.
type Sent = (String, Value);

/// Marks a room read up to `event_id` or its end, and gives back the request that moved the
/// fully read marker and the ones that sent receipts.
async fn mark_read(
    private_receipt: bool,
    event_id: Option<&EventId>,
    include_threaded_reply: bool,
) -> (Sent, Vec<Sent>) {
    let (server, client) = threaded_client().await;
    let room_id = room_id!("!receipts:example.org");
    let read = event_id!("$read");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let mut room = JoinedRoomBuilder::new(room_id)
        .add_timeline_event(factory.text_msg("read me").event_id(read));
    if include_threaded_reply {
        room = room.add_timeline_event(
            factory
                .text_msg("threaded reply")
                .in_thread(read, read)
                .event_id(event_id!("$threaded")),
        );
    }
    server.sync_room(&client, room).await;
    let base = format!("/_matrix/client/v3/rooms/{room_id}");
    let marker = if event_id.is_some() {
        post(&server, format!("{base}/read_markers"))
    } else {
        post_match(&server, format!(r"^{base}/receipt/m\.fully_read/.*$"))
    };
    marker.once().json(json!({})).await;
    let receipt_type = if private_receipt {
        "m.read.private"
    } else {
        "m.read"
    };
    post_match(&server, format!(r"^{base}/receipt/{receipt_type}/.*$"))
        .times(if event_id.is_some() { 1 } else { 2 })
        .json(json!({}))
        .await;

    dispatch_mark_read(&server, client, room_id, event_id, private_receipt, true).await;

    let (mut markers, receipts): (Vec<Sent>, Vec<Sent>) = requests(&server)
        .await
        .iter()
        .map(|request| (request.url.path(), request))
        .filter(|(path, _)| path.contains("/receipt/") || path.ends_with("/read_markers"))
        .map(|(path, request)| (path.to_owned(), request.body_json().unwrap()))
        .partition(|(path, _)| {
            path.contains("/receipt/m.fully_read/") || path.ends_with("/read_markers")
        });
    (markers.pop().expect("a marker request"), receipts)
}

#[tokio::test]
async fn marking_unread_writes_the_room_account_data_flag() {
    let room_id = room_id!("!unread:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    put_match(
        &server,
        r"^/_matrix/client/v3/user/.*/rooms/.*/account_data/m\.marked_unread$",
    )
    .once()
    .json(json!({}))
    .await;

    let mark = MarkUnreadParams {
        room_id: room_id.to_owned(),
        read_marker: None,
    };
    core.run(mark).await.unwrap();

    let body = sent(&server, "/account_data/m.marked_unread").await;
    assert_eq!(body["unread"], json!(true));
}

#[tokio::test]
async fn marking_unread_from_a_message_walks_the_read_marker_back() {
    let room_id = room_id!("!unread-from:example.org");
    let first = event_id!("$first");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let (server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.text_msg("first").event_id(first))
            .add_timeline_event(factory.text_msg("second").event_id(event_id!("$second"))),
    )
    .await;
    post(
        &server,
        format!("/_matrix/client/v3/rooms/{room_id}/read_markers"),
    )
    .once()
    .json(json!({}))
    .await;
    put_match(
        &server,
        r"^/_matrix/client/v3/user/.*/rooms/.*/account_data/m\.marked_unread$",
    )
    .once()
    .json(json!({}))
    .await;

    let mark = MarkUnreadParams {
        room_id: room_id.to_owned(),
        read_marker: Some(first.to_owned()),
    };
    let core = core_for(&server, room.client()).await;
    core.run(mark).await.unwrap();

    let body = sent(&server, "/read_markers").await;
    assert_eq!(body["m.fully_read"], json!("$first"));
    assert!(body.get("m.read").is_none());
}

#[rstest]
#[case::for_everyone(false)]
#[case::without_telling_the_room(true)]
#[tokio::test]
async fn marking_read_publishes_a_receipt_and_moves_the_marker(#[case] private_receipt: bool) {
    let ((_, body), receipts) = mark_read(private_receipt, Some(event_id!("$read")), false).await;

    assert_eq!(receipts[0].1["thread_id"], json!("main"));
    assert!(body.get("m.read").is_none(), "{body}");
    assert!(body.get("m.read.private").is_none(), "{body}");
    assert_eq!(
        body["m.fully_read"],
        json!("$read"),
        "the unread badge tracks the marker, so it has to move either way"
    );
}

#[tokio::test]
async fn reading_the_last_shown_message_covers_the_hidden_events_after_it() {
    let room_id = room_id!("!hidden-tail:example.org");
    let read = event_id!("$read");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let (server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.text_msg("read me").event_id(read))
            .add_timeline_event(call_membership(2)),
    )
    .await;
    post_match(&server, r"^/_matrix/client/v3/rooms/.*/receipt/m\.read/.*$")
        .once()
        .json(json!({}))
        .await;

    dispatch_mark_read(&server, room.client(), room_id, Some(read), false, false).await;

    let requests = requests(&server).await;
    let receipt = requests
        .iter()
        .find(|request| request.url.path().contains("/receipt/m.read/"))
        .expect("a read receipt");
    assert!(
        receipt.url.path().ends_with("/m.read/$call"),
        "{}",
        receipt.url
    );
}

#[tokio::test]
async fn marking_a_room_read_uses_the_latest_threaded_event() {
    let ((fully_read_path, body), receipts) = mark_read(false, None, true).await;

    assert_eq!(body, json!({}));
    assert!(receipts[0].0.ends_with("/m.read/$threaded"));
    assert!(fully_read_path.ends_with("/m.fully_read/$threaded"));
    assert!(
        receipts
            .iter()
            .any(|(path, body)| path.ends_with("/m.read/$read") && body["thread_id"] == "main"),
        "{receipts:?}"
    );
}

#[tokio::test]
async fn a_receipt_short_of_the_latest_message_leaves_the_marker() {
    let (server, client) = threaded_client().await;
    let room_id = room_id!("!receipts:example.org");
    let read = event_id!("$read");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let room = JoinedRoomBuilder::new(room_id)
        .add_timeline_event(factory.text_msg("read me").event_id(read));
    server.sync_room(&client, room).await;
    let base = format!("/_matrix/client/v3/rooms/{room_id}");
    post_match(&server, format!(r"^{base}/receipt/m\.read/.*$"))
        .once()
        .json(json!({}))
        .await;
    post(&server, format!("{base}/read_markers"))
        .times(0)
        .json(json!({}))
        .await;

    dispatch_mark_read(&server, client, room_id, Some(read), false, false).await;
}

async fn read_marker_for(fully_read: bool) -> Option<String> {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!marker:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let mut room = JoinedRoomBuilder::new(room_id)
        .add_timeline_bulk(one_and_two(&factory))
        .add_receipt(read_up_to(&factory, event_id!("$two"), me));
    if fully_read {
        room = room.add_account_data(factory.fully_read(event_id!("$one")));
    }
    server.sync_room(&client, room).await;

    let core = core_for(&server, client).await;
    let room_id = room_id.to_owned();
    core.run(ReadMarkerParams { room_id }).await.unwrap()
}

#[tokio::test]
async fn the_read_marker_is_the_fully_read_event() {
    let event_id = read_marker_for(true).await;
    assert_eq!(event_id.as_deref(), Some("$one"));
}

#[tokio::test]
async fn the_read_marker_falls_back_to_the_read_receipt() {
    let event_id = read_marker_for(false).await;
    assert_eq!(event_id.as_deref(), Some("$two"));
}

async fn sender_names(timeline: &Timeline) -> Vec<Option<String>> {
    let items = timeline.items().await;
    items
        .iter()
        .filter(|item| item.as_event().is_some())
        .map(|item| view(item, None).sender_name)
        .collect()
}

#[tokio::test]
async fn room_summary_clears_removed_avatars_when_rooms_are_reinserted() {
    let room_id = room_id!("!room-avatar:example.org");
    let avatar = mxc_uri!("mxc://example.org/room-picture");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let (server, room) =
        synced(JoinedRoomBuilder::new(room_id).add_state_event(factory.room_avatar().url(avatar)))
            .await;
    let client = room.client();
    let value = RoomListItem::from(room);
    let mut cache = HashMap::new();
    let set = VectorDiff::Set {
        index: 0,
        value: value.clone(),
    };
    room_view::enrich_room_batch(&[set], &mut cache).await;
    assert_eq!(
        room_row(&value, &cache).avatar_url.as_deref(),
        Some(avatar.as_str())
    );

    let cleared = raw(&json!({
        "content": {"url": null},
        "event_id": "$room-avatar-cleared",
        "origin_server_ts": 0,
        "sender": User::Alice,
        "state_key": "",
        "type": "m.room.avatar",
    }));
    let room = JoinedRoomBuilder::new(room_id).add_state_event(cleared);
    let value = RoomListItem::from(server.sync_room(&client, room).await);
    let inserted = VectorDiff::PushFront {
        value: value.clone(),
    };
    room_view::enrich_room_batch(&[inserted], &mut cache).await;

    let summary = room_row(&value, &cache);
    assert!(!summary.is_direct);
    assert_eq!(summary.avatar_url, None);
}

fn members(factory: &EventFactory, users: &[&UserId]) -> Vec<Raw<AnySyncStateEvent>> {
    let members = users.iter().map(|user| factory.member(*user).into_raw());
    let mut state: Vec<_> = members.collect();
    state.push(factory.power_levels().into_raw());
    state
}

/// A room where Alice mentions this account in "$mention".
async fn mentioned(room_id: &RoomId) -> (MatrixMockServer, Room) {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let members = members(&factory, &[me, User::Alice.into()]);
    let mention = factory
        .text_msg("hey")
        .mentions(Mentions::with_user_ids([me.to_owned()]))
        .event_id(event_id!("$mention"));
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_bulk(members)
        .add_timeline_event(mention);
    let room = server.sync_room(&client, room).await;
    (server, room)
}

#[tokio::test]
async fn a_mention_is_loud_from_the_ruleset_not_the_stamped_flag() {
    let (_server, room) = mentioned(room_id!("!mention:example.org")).await;
    let items = live(&room).await.items().await;

    let push = room
        .push_context()
        .await
        .expect("a push context")
        .expect("a room the ruleset can be evaluated against");
    let highlights = Highlights::compute(Some(&push), items.iter()).await;

    let mention = items
        .iter()
        .map(|item| {
            let me = Some(room.own_user_id());
            view::timeline_item(item, me, &highlights, &LocalContent::default())
        })
        .find_map(|view| match view.content {
            TimelineItemContentView::Message { .. } => Some(view.mention),
            _ => None,
        })
        .expect("the mentioning message");

    assert_eq!(mention, MentionView::Loud);
}

#[tokio::test]
async fn a_deleted_mention_is_not_highlighted() {
    let room_id = room_id!("!deleted-mention:example.org");
    let (server, room) = mentioned(room_id).await;
    let timeline = live(&room).await;

    let redaction = EventFactory::new()
        .room(room_id)
        .sender(User::Alice)
        .server_ts(4)
        .redaction(event_id!("$mention"))
        .event_id(event_id!("$redaction"));
    server
        .sync_room(
            &room.client(),
            JoinedRoomBuilder::new(room_id).add_timeline_event(redaction),
        )
        .await;

    let deleted = event_once(&timeline, |event| event.content().is_redacted()).await;
    let view = view(&deleted, Some(room.own_user_id()));

    assert!(matches!(
        view.content,
        TimelineItemContentView::Redacted { .. }
    ));
    assert_eq!(view.mention, MentionView::None);
}

#[tokio::test]
async fn a_live_redaction_drops_the_reactions() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!live-redaction:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let target = event_id!("$target");
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_bulk(members(&factory, &[me, User::Alice.into()]))
        .add_timeline_event(factory.text_msg("hey").event_id(target))
        .add_timeline_event(
            factory
                .reaction(target, "👍")
                .event_id(event_id!("$reaction")),
        );
    let room = server.sync_room(&client, room).await;
    let timeline = live(&room).await;

    let redaction = raw(&json!({
        "type": "m.room.redaction",
        "sender": User::Alice.to_string(),
        "event_id": "$redaction",
        "origin_server_ts": 1_000_000,
        "redacts": target,
        "content": { "redacts": target, "reason": "spam" },
    }));
    let update = JoinedRoomBuilder::new(room_id).add_timeline_event(redaction);
    server.sync_room(&client, update).await;

    let deleted = event_once(&timeline, |event| event.content().is_redacted()).await;
    let view = view(&deleted, Some(me));

    assert!(matches!(
        view.content,
        TimelineItemContentView::Redacted { .. }
    ));
    assert_eq!(view.reactions, []);
}

#[tokio::test]
async fn a_redaction_the_server_rejects_restores_the_message() {
    let (server, client) = joined(&[]).await;
    let me = client.user_id().unwrap();
    let room_id = room_id!("!rejected-redaction:example.org");
    let kept = event_id!("$kept");
    let factory = EventFactory::new().room(room_id).sender(me);
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_bulk(members(&factory, &[me]))
        .add_timeline_event(factory.text_msg("keep me").event_id(kept));
    let room = server.sync_room(&client, room).await;
    server
        .mock_room_redact()
        .respond_with(ResponseTemplate::new(403).set_body_json(json!({
            "errcode": "M_FORBIDDEN",
            "error": "You don't have permission to redact",
        })))
        .mount()
        .await;

    let timeline = Arc::new(live(&room).await);
    timeline
        .redact(&TimelineEventItemId::EventId(kept.to_owned()), None)
        .await
        .expect("the redaction is queued");

    let rejected = event_once(&timeline, |event| {
        matches!(
            event.redaction_send_state(),
            Some(EventSendState::SendingFailed {
                is_recoverable: false,
                ..
            })
        )
    })
    .await;
    assert!(
        rejected
            .as_event()
            .is_some_and(|event| event.content().is_redacted())
    );

    crate::subscriptions::abort_rejected_redaction(&timeline, &rejected);

    event_once(&timeline, |event| {
        event.event_id() == Some(kept)
            && !event.content().is_redacted()
            && event.redaction_send_state().is_none()
    })
    .await;
}

fn message_htmls(views: Vec<TimelineItemView>) -> Vec<String> {
    views
        .into_iter()
        .filter_map(|view| match view.content {
            TimelineItemContentView::Message { html, .. } => Some(html),
            _ => None,
        })
        .collect()
}

const TIME_HTML: &str = "<time datetime=\"1970-01-01T00:00:00Z\">1 Jan 1970, 00:00 (UTC)</time>";

#[tokio::test]
async fn incoming_messages_preserve_literal_markdown_and_authored_html() {
    let room_id = room_id!("!literal-markdown:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let plain = "*test* **bold** `code` ||bars|| $x$ $[unixtime 0] <b>literal</b>";
    let formatted = "<p>*test* **bold** `code` ||bars|| $x$ $[unixtime 0] <em>authored</em></p>";
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(factory.text_msg(plain).event_id(event_id!("$plain")))
            .add_timeline_event(
                factory
                    .text_html("fallback", formatted)
                    .event_id(event_id!("$formatted")),
            ),
    )
    .await;

    assert_eq!(
        message_htmls(views(&room, false).await),
        [
            "<span data-plain-body>*test* **bold** `code` ||bars|| $x$ $[unixtime 0] &lt;b&gt;literal&lt;/b&gt;</span>",
            formatted,
        ]
    );
}

#[tokio::test]
async fn a_time_element_survives_the_sdk_sanitizer() {
    let room_id = room_id!("!time:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let time = factory
        .text_html("$[unixtime 0]", TIME_HTML)
        .event_id(event_id!("$time"));
    let (_server, room) = synced(JoinedRoomBuilder::new(room_id).add_timeline_event(time)).await;

    assert_eq!(message_htmls(views(&room, false).await), [TIME_HTML]);
}

#[tokio::test]
async fn an_edit_renders_the_formatted_body_of_its_new_content() {
    let room_id = room_id!("!edited-time:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let original = event_id!("$original");
    let before = factory
        .text_html("before", "<em>before</em>")
        .event_id(original);
    let new = RoomMessageEventContentWithoutRelation::text_html("$[unixtime 0]", TIME_HTML);
    let edit = factory
        .text_html("* fallback", "* <em>fallback</em>")
        .edit(original, new)
        .event_id(event_id!("$edit"));
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id)
            .add_timeline_event(before)
            .add_timeline_event(edit),
    )
    .await;

    assert_eq!(message_htmls(views(&room, false).await), [TIME_HTML]);
}

#[tokio::test]
async fn a_local_echo_keeps_the_formatted_body_it_was_sent_with() {
    let (server, room) = synced(JoinedRoomBuilder::new(room_id!("!echo-time:example.org"))).await;
    server.mock_room_send().error500().mount().await;
    let timeline = live(&room).await;

    timeline
        .send(RoomMessageEventContent::text_html("$[unixtime 0]", TIME_HTML).into())
        .await
        .expect("the message is queued");
    let (echoes, _) = room.send_queue().subscribe().await.expect("the send queue");

    event_once(&timeline, |_| true).await;
    let items = timeline.items().await;
    let htmls = |local_content: &LocalContent| {
        let me = Some(room.own_user_id());
        let view = |item| view::timeline_item(item, me, &Highlights::default(), local_content);
        message_htmls(items.iter().map(view).collect())
    };

    assert_eq!(htmls(&LocalContent::new(&echoes)), [TIME_HTML]);
    assert_ne!(
        htmls(&LocalContent::default()),
        [TIME_HTML],
        "the SDK's own copy of a local echo drops the time element"
    );
}

#[tokio::test]
async fn an_invite_joined_without_a_required_state_member_becomes_joined() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let own = client.user_id().unwrap();
    let room_id = room_id!("!joined-invite:example.org");
    let sliding_sync = client
        .sliding_sync("invite")
        .unwrap()
        .build()
        .await
        .unwrap();
    sliding_sync.add_room_subscriptions(&[room_id], None, true);
    let stream = sliding_sync.sync();
    pin_mut!(stream);
    let respond = |room: Value| {
        Mock::given(method("POST"))
            .and(path(
                "/_matrix/client/unstable/org.matrix.simplified_msc3575/sync",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "pos": "1", "lists": {}, "rooms": { room_id.as_str(): room }, "extensions": {}
            })))
    };

    let invite = respond(json!({
        "initial": true,
        "invite_state": [
            {"content": {"name": "Invited"}, "sender": User::Alice, "state_key": "", "type": "m.room.name"},
            {"content": {"membership": "invite"}, "sender": User::Alice, "state_key": own, "type": "m.room.member"}
        ]
    }))
    .mount_as_scoped(server.server())
    .await;
    stream.next().await.unwrap().unwrap();
    drop(invite);
    let room = client.get_room(room_id).unwrap();
    assert_eq!(room.state(), RoomState::Invited);

    get(&server, "/_matrix/client/v3/joined_rooms")
        .json(json!({"joined_rooms": [room_id]}))
        .await;
    let watcher =
        matrix_sdk::executor::spawn(crate::rooms::reconcile_joined_invites(client.clone()));
    let join = respond(json!({
        "initial": false,
        "name": "Invited",
        "timeline": [{
            "content": {"membership": "join"}, "event_id": "$join", "origin_server_ts": 1,
            "sender": own, "state_key": own, "type": "m.room.member",
            "unsigned": {"prev_content": {"membership": "invite"}}
        }],
        "required_state": [
            {"content": {"name": "Invited"}, "event_id": "$name", "origin_server_ts": 1, "sender": User::Alice, "state_key": "", "type": "m.room.name"}
        ]
    }))
    .mount_as_scoped(server.server())
    .await;
    stream.next().await.unwrap().unwrap();
    drop(join);

    tokio::time::timeout(Duration::from_secs(2), async {
        while client.get_room(room_id).unwrap().state() != RoomState::Joined {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the joined invite is marked joined");
    watcher.abort();
}

#[tokio::test]
async fn redacting_an_event_outside_the_timeline_redacts_it_in_the_room() {
    let room_id = room_id!("!calendar:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    server
        .mock_room_redact()
        .ok(event_id!("$redaction"))
        .expect(1)
        .mount()
        .await;

    let redact = json!({ "room_id": room_id, "event_id": "$calendar-entry" });
    let redact: RedactParams = serde_json::from_value(redact).unwrap();
    core.run(redact).await.unwrap();
}

#[tokio::test]
async fn a_new_calendar_room_is_set_up_by_its_creator() {
    let (server, core) = signed_in(&[]).await;
    server.mock_create_room().ok().mock_once().mount().await;
    get_match(&server, r"/rooms/.*/state/chat\.commet\.calendars/?$")
        .refuse(404, "M_NOT_FOUND")
        .await;
    server
        .mock_room_send()
        .for_type("chat.commet.calendar_create".into())
        .ok(event_id!("$calendar"))
        .expect(1)
        .mount()
        .await;
    put_match(&server, r"/rooms/.*/state/chat\.commet\.calendars/?$")
        .and(body_json(json!({ "calendars": ["$calendar"] })))
        .once()
        .json(json!({ "event_id": "$state" }))
        .await;

    let create: CreateParams = serde_json::from_value(json!({
        "name": "Raids", "kind": "calendar", "public": false, "encrypted": false,
        "invite": [], "federate": true,
    }))
    .unwrap();
    core.run(create).await.unwrap();
}

#[tokio::test]
async fn an_encrypted_private_space_includes_encryption_in_its_creation_request() {
    let (server, core) = signed_in(&[]).await;
    post(&server, "/_matrix/client/v3/createRoom")
        .and(body_partial_json(json!({
            "creation_content": { "type": "m.space" },
            "initial_state": [{
                "type": "m.room.encryption",
                "state_key": "",
                "content": { "algorithm": "m.megolm.v1.aes-sha2" }
            }]
        })))
        .once()
        .json(json!({ "room_id": "!space:example.org" }))
        .await;

    let create: CreateParams = serde_json::from_value(json!({
        "name": "Private space", "kind": "space", "public": false, "encrypted": true,
        "invite": [], "federate": true,
    }))
    .unwrap();
    core.run(create).await.unwrap();
}

fn calendar_event(event_id: &str, uid: &str) -> Value {
    json!({
        "type": "chat.commet.calendar_events", "event_id": event_id,
        "sender": "@ana:example.org", "origin_server_ts": 1,
        "room_id": "!calendar:example.org",
        "content": {
            "format": "chat.commet.calendar.event.rfc8984",
            "events": [{ "event": { "uid": uid, "start": "2026-10-01T20:00:00" } }]
        }
    })
}

#[tokio::test]
async fn a_calendar_reload_reads_back_only_to_what_it_already_has() {
    let room_id = room_id!("!calendar:example.org").to_owned();
    let (server, core) = signed_in(&[&room_id]).await;
    let redaction = json!({
        "type": "m.room.redaction", "event_id": "$r",
        "sender": "@ana:example.org", "origin_server_ts": 2,
        "room_id": "!calendar:example.org",
        "redacts": "$a", "content": { "redacts": "$a" }
    });
    let first = vec![raw::<AnyTimelineEvent>(&calendar_event("$a", "raid"))];
    let second = vec![
        raw::<AnyTimelineEvent>(&calendar_event("$b", "picnic")),
        raw(&redaction),
        raw(&calendar_event("$a", "raid")),
    ];
    for page in [
        RoomMessagesResponseTemplate::default().events(first),
        RoomMessagesResponseTemplate::default()
            .events(second)
            .end_token("older"),
    ] {
        server
            .mock_room_messages()
            .ok(page)
            .mock_once()
            .mount()
            .await;
    }

    let session = core.signed_in().unwrap();
    for expected in ["$a", "$b"] {
        let calendar = session.read_calendar(&room_id).await.unwrap().view();
        let ids: Vec<_> = calendar
            .entries
            .iter()
            .map(|entry| entry.event_id.as_str())
            .collect();
        assert_eq!(ids, [expected]);
    }
}

#[tokio::test]
async fn an_emptied_state_event_is_a_state_event_not_a_deleted_message() {
    let event_id = event_id!("$cleared");
    let cleared = json!({
        "type": "m.room.pinned_events",
        "state_key": "",
        "event_id": event_id,
        "sender": User::Alice.to_string(),
        "origin_server_ts": 1,
        "content": {},
    });
    let (_server, room) = synced(
        JoinedRoomBuilder::new(room_id!("!cleared:example.org")).add_timeline_event(raw(&cleared)),
    )
    .await;

    match find_view(views(&room, true).await, event_id).content {
        TimelineItemContentView::StateEvent {
            event_type,
            state_key,
            change,
            ..
        } => {
            assert_eq!(event_type, "m.room.pinned_events");
            assert_eq!(state_key, "");
            assert!(change.is_none());
        }
        other => panic!("expected a state event, got {other:?}"),
    }
}

#[tokio::test]
async fn an_ignore_change_resyncs_rooms_with_their_history_gap() {
    let (server, client) = joined(&[]).await;
    let room_id = room_id!("!ignored:example.org");
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let ignore_change = Arc::new(AtomicBool::new(false));

    let room_update = |events: &[&Raw<AnySyncTimelineEvent>]| {
        json!({
            room_id.as_str(): {
                "initial": true,
                "limited": true,
                "prev_batch": "before-h2",
                "timeline": events,
            }
        })
    };
    let h2 = factory.text_msg("h2").event_id(event_id!("$h2"));
    let h2 = h2.into_raw_sync();
    let new1 = factory.text_msg("new1").event_id(event_id!("$new1"));
    let new1 = new1.into_raw_sync();
    let first_sync = room_update(&[&h2]);
    let resync = room_update(&[&h2, &new1]);

    let trigger = ignore_change.clone();
    let ignore_sent = AtomicBool::new(false);
    post(
        &server,
        "/_matrix/client/unstable/org.matrix.simplified_msc3575/sync",
    )
    .with(move |request: &Request| {
        let body: Value = request.body_json().unwrap();
        let has_pos = request.url.query_pairs().any(|(key, _)| key == "pos");
        let mut response = json!({"pos": "1", "lists": {}, "rooms": {}, "extensions": {}});
        if body["conn_id"] != "encryption" {
            if !has_pos {
                response["rooms"] = if trigger.load(Ordering::SeqCst) {
                    resync.clone()
                } else {
                    first_sync.clone()
                };
            } else if trigger.load(Ordering::SeqCst) && !ignore_sent.swap(true, Ordering::SeqCst) {
                response["extensions"] = json!({"account_data": {"global": [{
                    "type": "m.ignored_user_list",
                    "content": {"ignored_users": {"@troll:localhost": {}}},
                }]}});
            }
        }
        ResponseTemplate::new(200)
            .set_body_json(response)
            .set_delay(Duration::from_millis(100))
    })
    .await;
    get_match(&server, r"^/_matrix/client/v3/rooms/.*/messages$")
        .and(query_param("from", "before-h2"))
        .json(json!({
            "start": "before-h2",
            "chunk": [factory.text_msg("h1").event_id(event_id!("$h1")).into_raw_timeline()],
        }))
        .await;

    let sync_service = session::start_sync(client.clone()).await.unwrap();
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));
    set_session(
        &core,
        Some(Session {
            account_id: "test".to_owned(),
            client: client.clone(),
            sync_service: sync_service.clone(),
            homeserver: server.server().uri(),
            state: Arc::default(),
        }),
    );
    let session = core.signed_in().unwrap();
    session.watch_ignored_history(&sync_service);

    tokio::time::timeout(Duration::from_secs(10), async {
        while client.get_room(room_id).is_none() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap();
    let timeline = session.timeline(&room_id.to_owned()).await.unwrap();
    ignore_change.store(true, Ordering::SeqCst);
    event_once(&timeline, |event| {
        event.event_id() == Some(event_id!("$new1"))
    })
    .await;
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            timeline.paginate_backwards(20).await.unwrap();
            if event_ids(&timeline).await.contains(&"$h1".to_owned()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(event_ids(&timeline).await, ["$h1", "$h2", "$new1"]);
}

#[rstest]
#[case::poll(
    "create_poll",
    json!({"question": "Lunch?", "answers": ["Soup", "Pasta"], "undisclosed": false, "max_selections": 1})
)]
#[case::location("send_location", json!({"body": "here", "geo_uri": "geo:48,2"}))]
#[case::raw_event(
    "send_raw_event",
    json!({"event_type": "m.room.message", "content": {"msgtype": "m.text", "body": "hello"}})
)]
#[tokio::test]
async fn message_types_send_the_selected_profile(
    #[case] method_name: &str,
    #[case] mut params: Value,
) {
    let room_id = room_id!("!profile:example.org");
    let (server, core) = signed_in(&[room_id]).await;
    put_match(&server, r"^/_matrix/client/v3/rooms/.*/send/")
        .json(json!({"event_id": "$sent"}))
        .await;
    subscribe(&core, room_id, TimelineFocusView::Live).await;
    params["room_id"] = json!(room_id);
    params["persona"] = json!({
        "id": "kris", "display_name": "Kris", "avatar_url": "mxc://example.org/kris",
        "pronouns": [{"summary": "they/them", "language": "en"}],
        "color_on_light": null, "color_on_dark": null, "has_fallback": true,
    });
    core.call(&format!("messages.{method_name}"), &params.to_string())
        .await
        .unwrap();

    let sent = sent(&server, "/send/").await;
    let profile = &sent[PER_MESSAGE_PROFILE];
    assert_eq!(profile["id"], "kris", "{sent}");
    assert_eq!(profile["displayname"], "Kris", "{sent}");
    assert_eq!(profile["avatar_url"], "mxc://example.org/kris", "{sent}");
    assert_ne!(profile["has_fallback"], true, "{sent}");
}

async fn serve_account_data(server: &MatrixMockServer, event_type: &str, content: &Value) {
    let event_type = event_type.replace('.', "\\.");
    get_match(server, format!("/account_data/{event_type}$"))
        .json(content)
        .await;
}

#[rstest]
#[case::profile_of_the_room(json!({"profileId": "room"}), Some("Room profile"))]
#[case::expired(json!({"profileId": "room", "validUntil": 1}), Some("Account profile"))]
#[case::none_for_the_room(Value::Null, Some("Account profile"))]
#[case::turned_off_in_the_room(json!(false), None)]
#[tokio::test]
async fn notification_replies_resolve_room_and_account_profiles(
    #[case] association: Value,
    #[case] expected: Option<&str>,
) {
    let room_id = room_id!("!profile:example.org");
    let (server, client) = joined(&[room_id]).await;
    let documents = [
        (
            "fyi.cisnt.permessageprofile.roomassociation",
            json!({"associations": {room_id.as_str(): association}}),
        ),
        (
            "fyi.cisnt.permessageprofile.globalassociation",
            json!({"association": {"profileId": "account"}}),
        ),
        (
            "fi.mau.msc4461.per_message_profiles.v3",
            json!({"profiles": [
                {"id": "room", "displayname": "Room profile"},
                {"id": "account", "displayname": "Account profile"},
            ]}),
        ),
    ];
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            for (event_type, content) in &documents {
                builder.add_custom_global_account_data(
                    json!({"type": event_type, "content": content}),
                );
            }
        })
        .await;
    for (event_type, content) in &documents {
        serve_account_data(&server, event_type, content).await;
    }
    let (_, profile) = crate::personas::notification_reply(&client, room_id, "hi")
        .await
        .unwrap();
    let stored = crate::personas::stored_reply_profile(&client, room_id)
        .await
        .unwrap();
    for profile in [profile, stored] {
        let name = profile.and_then(|profile| profile.display_name);
        assert_eq!(name.as_deref(), expected);
    }
}

#[rstest]
#[case::shorthand(true, "k: hi", "hi", "Kris")]
#[case::plain(true, "hello", "hello", "Account profile")]
#[case::proxying_off(false, "k: hi", "k: hi", "Account profile")]
#[tokio::test]
async fn a_notification_reply_follows_a_profile_shorthand_when_proxying_is_on(
    #[case] proxying: bool,
    #[case] body: &str,
    #[case] expected_text: &str,
    #[case] expected_profile: &str,
) {
    let room_id = room_id!("!profile:example.org");
    let (server, client) = joined(&[room_id]).await;
    for (event_type, content) in [
        (
            "fyi.cisnt.permessageprofile.roomassociation",
            json!({"associations": {}}),
        ),
        (
            "fyi.cisnt.permessageprofile.globalassociation",
            json!({"association": {"profileId": "account"}}),
        ),
        (
            "fi.mau.msc4461.per_message_profiles.v3",
            json!({"profiles": [
                {"id": "account", "displayname": "Account profile"},
                {"id": "kris", "displayname": "Kris", "triggers": [{"prefix": "k:"}]},
            ]}),
        ),
        (
            "moe.sable.next.settings",
            json!({"settings": {"personaProxying": proxying}}),
        ),
    ] {
        serve_account_data(&server, event_type, &content).await;
    }

    let (text, profile) = crate::personas::notification_reply(&client, room_id, body)
        .await
        .unwrap();

    assert_eq!(text, expected_text);
    assert_eq!(
        profile.and_then(|profile| profile.display_name).as_deref(),
        Some(expected_profile)
    );
}

#[tokio::test]
async fn thread_actions_refuse_the_context_of_a_thread_root() {
    let (server, client) = threaded_client().await;
    let room_id = room_id!("!linked-root:example.org").to_owned();
    let event_id = event_id!("$root").to_owned();
    let factory = EventFactory::new().room(&room_id).sender(User::Alice);
    server.sync_joined_room(&client, &room_id).await;
    server
        .mock_room_event_context()
        .match_event_id()
        .ok(RoomContextResponseTemplate::new(
            factory.text_msg("root").event_id(&event_id).into_event(),
        ))
        .mount()
        .await;
    let core = core_for(&server, client).await;
    let root = event_id.clone();
    let subscription = subscribe(&core, &room_id, TimelineFocusView::Event { event_id }).await;
    let refused = core
        .signed_in()
        .unwrap()
        .subscribed_timeline(&room_id, Some(&root), Some(subscription))
        .await;
    assert!(matches!(
        refused.unwrap_err().code,
        RpcCode::UnknownSubscription
    ));
}

#[tokio::test]
async fn thread_actions_accept_linked_context_only_for_its_inferred_root() {
    let (server, client) = threaded_client().await;
    let room_id = room_id!("!linked-thread:example.org").to_owned();
    let root = event_id!("$root").to_owned();
    let target = event_id!("$older-reply").to_owned();
    let factory = EventFactory::new().room(&room_id).sender(User::Alice);
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&*room_id)
                .add_timeline_event(factory.text_msg("root").event_id(&root)),
        )
        .await;
    server
        .mock_room_event_context()
        .match_event_id()
        .ok(RoomContextResponseTemplate::new(
            factory
                .text_msg("older reply")
                .event_id(&target)
                .in_thread(&root, &root)
                .into_event(),
        ))
        .mount()
        .await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    let focus = TimelineFocusView::Event {
        event_id: target.clone(),
    };
    let subscription = Some(subscribe(&core, &room_id, focus).await);
    let timeline = session
        .subscribed_timeline(&room_id, Some(&root), subscription)
        .await
        .unwrap();
    assert!(timeline.is_threaded());
    session
        .fetch_event_details(&room_id, &target, Some(&root), subscription)
        .await
        .expect("the linked context holds the reply, which the thread's own timeline does not");
    let other_root = event_id!("$other").to_owned();
    let elsewhere = room_id!("!other:example.org").to_owned();
    for (room_id, root) in [(&room_id, &other_root), (&elsewhere, &root)] {
        let refused = session
            .subscribed_timeline(room_id, Some(root), subscription)
            .await;
        assert!(matches!(
            refused.unwrap_err().code,
            RpcCode::UnknownSubscription
        ));
    }
}

#[tokio::test]
async fn redacting_a_topic_the_server_already_stripped_leaves_the_room_without_topic() {
    let server = MatrixMockServer::new().await;
    let directory = tempfile::tempdir().unwrap();
    let client = server
        .client_builder()
        .on_builder(|builder| builder.sqlite_store(directory.path(), None))
        .build()
        .await;
    let room_id = room_id!("!redacted-topic:example.org");
    let topic = raw(&json!({
        "type": "m.room.topic",
        "state_key": "",
        "sender": User::Alice.to_string(),
        "event_id": "$topic",
        "origin_server_ts": 1_000_000,
        "content": {},
    }));
    let room = JoinedRoomBuilder::new(room_id).add_state_event(topic);
    let room = server.sync_room(&client, room).await;
    assert_eq!(room.topic(), None);

    let redaction = raw(&json!({
        "type": "m.room.redaction",
        "sender": User::Alice.to_string(),
        "event_id": "$redaction",
        "origin_server_ts": 2_000_000,
        "redacts": "$topic",
        "content": { "redacts": "$topic" },
    }));
    let room = JoinedRoomBuilder::new(room_id).add_timeline_event(redaction);
    let room = server.sync_room(&client, room).await;

    assert_eq!(room.topic(), None);
    let stored = client
        .state_store()
        .get_state_event(room_id, StateEventType::RoomTopic, "")
        .await
        .unwrap()
        .expect("the redacted topic is kept");
    assert!(
        serde_json::to_value(stored).unwrap()["unsigned"]
            .get("redacted_because")
            .is_some()
    );
}

#[tokio::test]
async fn room_summary_carries_the_rooms_own_media_preview_level() {
    let room_id = room_id!("!previews:example.org");
    let level = |event_type: &str, level: &str| {
        JoinedRoomBuilder::new(room_id).add_account_data(raw(&json!({
            "type": event_type,
            "content": { "media_previews": level },
        })))
    };
    let (server, room) = synced(level("io.element.msc4278.media_preview_config", "off")).await;
    let client = room.client();
    let item = RoomListItem::from(room);
    let mut cache = HashMap::new();
    room_view::enrich_rooms([&item], &mut cache).await;
    assert_eq!(
        room_row(&item, &cache).media_previews,
        Some(MediaPreviewsView::Off)
    );

    let stable = level("m.media_preview_config", "private");
    server.sync_room(&client, stable).await;
    room_view::enrich_rooms([&item], &mut cache).await;
    assert_eq!(
        room_row(&item, &cache).media_previews,
        Some(MediaPreviewsView::Off),
        "a row update alone does not read the store again"
    );
    room_view::refresh_media_previews([&item], &mut cache).await;
    assert_eq!(
        room_row(&item, &cache).media_previews,
        Some(MediaPreviewsView::Private)
    );
}

fn room_row(
    item: &RoomListItem,
    cache: &HashMap<OwnedRoomId, room_view::RoomInfo>,
) -> RoomListItemView {
    room_view::room_list_item(item, cache, &Ruleset::new(), &Nicknames::default())
}

#[tokio::test]
async fn a_reply_to_a_missing_event_is_fetched_once() {
    let room_id = room_id!("!missing-reply:example.org").to_owned();
    let reply_id = event_id!("$reply").to_owned();
    let factory = EventFactory::new().room(&room_id).sender(User::Alice);
    let reply = factory
        .text_msg("nice")
        .reply_to(event_id!("$gone"))
        .event_id(&reply_id);
    let (server, room) = synced(JoinedRoomBuilder::new(&*room_id).add_timeline_event(reply)).await;
    get_match(&server, "/event/.*gone$")
        .refuse(404, "M_NOT_FOUND")
        .await;
    let core = core_for(&server, room.client()).await;
    let session = core.signed_in().unwrap();

    for _ in 0..2 {
        session
            .fetch_event_details(&room_id, &reply_id, None, None)
            .await
            .unwrap();
        session.state().timelines.rooms.lock().clear();
    }

    let fetches = requests(&server)
        .await
        .iter()
        .filter(|request| request.url.path().ends_with("gone"))
        .count();
    assert_eq!(fetches, 1);
}

#[tokio::test]
async fn forwarded_pagination_changes_replace_the_status_snapshot() {
    let latest = Arc::new(Mutex::new(PaginationStatus::Paginating));
    let idle = PaginationStatus::Idle {
        hit_timeline_start: false,
    };
    let emitted = Mutex::new(Vec::new());
    crate::subscriptions::forward_pagination(
        SubscriptionId(1),
        futures_util::stream::iter([idle]),
        Arc::clone(&latest),
        |event| emitted.lock().push(event),
    )
    .await;
    assert_eq!(*latest.lock(), idle);
    assert_eq!(emitted.lock().len(), 1);
}
