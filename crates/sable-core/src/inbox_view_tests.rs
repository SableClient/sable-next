use matrix_sdk::Client;
use matrix_sdk::ruma::{RoomId, room_id};
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk_test::{JoinedRoomBuilder, LeftRoomBuilder, User, event_factory::EventFactory};
use serde_json::json;
use tokio::sync::mpsc::UnboundedReceiver;
use wiremock::matchers::{method, path_regex};
use wiremock::{Mock, ResponseTemplate};

use super::*;
use crate::api::notifications::InboxFilter;
use crate::test_support::{next_event, signed_in_core};
use crate::view::apply_diff;

fn item(event_id: &str, ts: u64) -> InboxItemView {
    InboxItemView {
        room_id: "!room:example.org".to_owned(),
        event_id: event_id.to_owned(),
        ts,
        sender: "@alice:example.org".to_owned(),
        sender_name: None,
        body: None,
        emotes: Vec::new(),
        highlight: false,
        is_direct: false,
        encrypted: false,
        read: false,
        thread_root: None,
        reply: false,
    }
}

#[test]
fn nothing_is_pushed_when_nothing_changed() {
    let mut feed = Feed::default();
    let diffs = feed.loaded(Ok((vec![item("$a", 1)], false)));
    assert!(feed.publish(&diffs).is_some());

    let diffs = feed.loaded(Ok((vec![item("$a", 1)], false)));
    assert!(feed.publish(&diffs).is_none());
}

#[test]
fn a_failed_load_keeps_the_entries_and_a_later_one_clears_the_failure() {
    let mut feed = Feed::default();
    feed.loaded(Ok((vec![item("$a", 1)], false)));

    assert!(
        feed.loaded(Err(crate::protocol::RpcCode::Unavailable.into()))
            .is_empty()
    );
    assert_eq!(feed.items.len(), 1);
    assert!(feed.status().failed);

    feed.loaded(Ok((vec![item("$a", 1)], false)));
    assert!(!feed.status().failed);
}

#[test]
fn a_failed_catch_up_stays_reported_while_loads_work() {
    let mut feed = Feed::default();
    feed.status.checking = true;
    feed.catch_up_ended(true);
    feed.loaded(Ok((Vec::new(), false)));

    let status = feed.status();
    assert!(status.failed && status.checked && !status.checking);
}

async fn sync_unread(server: &MatrixMockServer, client: &Client, room_id: &RoomId, count: u64) {
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            client,
            JoinedRoomBuilder::new(room_id)
                .add_state_event(factory.member(client.user_id().unwrap()))
                .add_state_event(factory.member(User::Alice))
                .add_state_event(factory.power_levels())
                .set_unread_notifications_count(
                    json!({"notification_count": count, "highlight_count": count}),
                ),
        )
        .await;
}

async fn serve_mentions(server: &MatrixMockServer, client: &Client, room: &str, times: &[u64]) {
    let events: Vec<_> = times
        .iter()
        .map(|ts| {
            json!({
                "type": "m.room.message", "event_id": format!("${room}{ts}"), "sender": User::Alice,
                "origin_server_ts": ts,
                "content": {
                    "msgtype": "m.text", "body": "hello",
                    "m.mentions": {"user_ids": [client.user_id()]}
                },
            })
        })
        .collect();
    Mock::given(method("GET"))
        .and(path_regex(format!("/rooms/.*{room}.*/messages$")))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"start": "p0", "chunk": events, "state": []})),
        )
        .mount(server.server())
        .await;
}

async fn listed(
    events: &mut UnboundedReceiver<CoreEvent>,
    items: &mut Vec<InboxItemView>,
    done: impl Fn(&[InboxItemView], InboxStatusView) -> bool,
) {
    next_event(events, |event| {
        let CoreEvent::InboxViewDiff { diffs, status, .. } = event else {
            return None;
        };
        for diff in &diffs {
            apply_diff(items, diff);
        }
        done(items, status).then_some(())
    })
    .await;
}

fn everything_unread() -> SubscribeInboxParams {
    SubscribeInboxParams {
        filter: InboxFilter::All,
        include_read: false,
        limit: 30,
        room_id: None,
        query: None,
    }
}

#[tokio::test]
async fn the_inbox_follows_rooms_that_gain_unread_or_are_left() {
    let server = MatrixMockServer::new().await;
    server.mock_room_state_encryption().plain().mount().await;
    let client = server.client_builder().build().await;
    let (first, second) = (
        room_id!("!first:example.org"),
        room_id!("!second:example.org"),
    );
    sync_unread(&server, &client, first, 1).await;
    sync_unread(&server, &client, second, 0).await;
    serve_mentions(&server, &client, "first", &[100]).await;
    serve_mentions(&server, &client, "second", &[100]).await;
    let (core, mut events) = signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();

    let opened = session.subscribe_inbox(everything_unread()).await.unwrap();
    assert!(opened.items.is_empty() && opened.status.checking);
    let mut items = opened.items;
    listed(&mut events, &mut items, |items, status| {
        assert!(!status.checked || items.len() == 1);
        status.checked && !status.checking
    })
    .await;
    assert_eq!(items[0].event_id, "$first100");

    sync_unread(&server, &client, second, 1).await;
    listed(&mut events, &mut items, |items, _| items.len() == 2).await;
    assert!(items.iter().any(|item| item.event_id == "$second100"));

    server
        .sync_room(&client, LeftRoomBuilder::new(second))
        .await;
    listed(&mut events, &mut items, |items, _| items.len() == 1).await;
    assert_eq!(items[0].event_id, "$first100");
}

#[tokio::test]
async fn a_room_full_of_mentions_does_not_hide_the_others() {
    let server = MatrixMockServer::new().await;
    server.mock_room_state_encryption().plain().mount().await;
    let client = server.client_builder().build().await;
    let (busy, quiet) = (
        room_id!("!busy:example.org"),
        room_id!("!quiet:example.org"),
    );
    let many: Vec<u64> = (101..=112).rev().collect();
    sync_unread(&server, &client, busy, 12).await;
    sync_unread(&server, &client, quiet, 1).await;
    serve_mentions(&server, &client, "busy", &many).await;
    serve_mentions(&server, &client, "quiet", &[100]).await;
    let (core, _events) = signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.backfill_inbox(false, None).await.unwrap();

    let page = async |limit| {
        let params = SubscribeInboxParams {
            limit,
            ..everything_unread()
        };
        load(&session, &params).await.unwrap()
    };
    let (items, has_more) = page(2).await;
    assert_eq!(items.last().unwrap().room_id, quiet.as_str());
    assert!(!has_more);
    let (items, has_more) = page(1).await;
    assert!(items.iter().all(|item| item.room_id == busy.as_str()));
    assert!(has_more);
}
