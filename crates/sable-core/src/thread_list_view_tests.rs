use matrix_sdk::Client;
use matrix_sdk::ruma::room_id;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk_test::{JoinedRoomBuilder, User, event_factory::EventFactory};
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedReceiver;
use wiremock::matchers::{method, path_regex, query_param, query_param_is_missing};
use wiremock::{Mock, ResponseTemplate};

use super::*;
use crate::api::timeline::TimelineReadDiagnostics;
use crate::protocol::{ThreadSummaryView, VectorDiff};
use crate::test_support::{next_event, signed_in_core, thread_root, thread_summary};
use crate::view::apply_diff;

const NOW: u64 = ACTIVITY_WINDOW_MS * 2;
const ME: &str = "@me:example.org";
const BOB: &str = "@bob:example.org";

fn event(name: &str) -> OwnedEventId {
    OwnedEventId::try_from(format!("${name}")).unwrap()
}

/// Its latest reply is `$<name>-latest`.
fn root(name: &str, replies: u32, at: u64, sender: &str) -> TimelineItemView {
    let summary = ThreadSummaryView {
        latest_event_id: Some(format!("${name}-latest")),
        ..thread_summary(replies, at, sender, false)
    };
    thread_root(name, 1, summary)
}

fn receipt(name: &str, unread: u32, event_id: Option<&str>) -> ThreadReadDiagnostics {
    ThreadReadDiagnostics {
        root_event_id: format!("${name}"),
        receipt_timestamp: None,
        read: reads_of(unread, event_id),
    }
}

fn reads_of(unread: u32, event_id: Option<&str>) -> TimelineReadDiagnostics {
    TimelineReadDiagnostics {
        unread,
        notifying: 0,
        highlight: 0,
        receipt_event_id: event_id.map(ToOwned::to_owned),
    }
}

fn reads(threads: Vec<ThreadReadDiagnostics>, unthreaded: Option<u64>) -> UnreadDiagnosticsView {
    UnreadDiagnosticsView {
        main: reads_of(0, None),
        server_notifications: 0,
        server_highlights: 0,
        unthreaded_receipt_timestamp: unthreaded,
        threads,
    }
}

fn list(previews: ThreadPreviewsView) -> ThreadList {
    ThreadList::new(OwnedUserId::try_from(ME).unwrap(), previews, NOW)
}

fn listing(roots: Vec<TimelineItemView>, answer: UnreadDiagnosticsView) -> (ThreadList, Vec<Job>) {
    let mut list = list(ThreadPreviewsView::None);
    list.loaded(false, Ok((roots, None)));
    let load = list.load;
    let jobs = list.done(Done::Reads {
        load,
        reads: Ok(answer),
    });
    (list, jobs)
}

fn names(list: &ThreadList) -> Vec<&str> {
    list.by_activity().into_iter().map(root_key).collect()
}

fn unread(list: &ThreadList) -> Vec<(&str, bool, u32)> {
    list.shown
        .unread
        .iter()
        .map(|thread| (thread.root_id.as_str(), thread.fresh, thread.replies))
        .collect()
}

#[test]
fn a_refresh_reads_every_loaded_page_again_and_sends_only_the_changed_thread() {
    let mut list = list(ThreadPreviewsView::None);
    let (a, b) = (root("a", 1, NOW - 1, BOB), root("b", 1, NOW - 2, BOB));
    list.loaded(false, Ok((vec![a.clone()], Some("page2".to_owned()))));
    let Some(Job::Load { from, pages, .. }) = list.start_load(true) else {
        panic!("there is a second page");
    };
    assert_eq!((from.as_deref(), pages), (Some("page2"), 1));
    list.loaded(true, Ok((vec![a, b.clone()], None)));
    assert_eq!(names(&list), ["$a", "$b"]);
    assert!(list.start_load(true).is_none());
    list.flush();

    let Some(Job::Load { from, pages, .. }) = list.start_load(false) else {
        panic!("a refresh always loads");
    };
    assert_eq!((from, pages), (None, 2));
    list.loaded(false, Ok((vec![root("a", 2, NOW, BOB), b], None)));

    let change = list.flush().unwrap();
    assert!(
        matches!(change.roots.as_slice(), [VectorDiff::Set { index: 0, value }] if value.id == "a")
    );
    assert!(list.flush().is_none());
}

#[test]
fn only_a_load_the_reader_waits_for_shows_as_loading_and_a_failed_one_keeps_the_threads() {
    let mut list = list(ThreadPreviewsView::None);
    list.start_load(false);
    assert!(list.loading);
    list.loaded(false, Ok((vec![root("a", 1, NOW, BOB)], None)));

    list.start_load(false);
    assert!(!list.loading);
    list.loaded(false, Err(RpcCode::Unavailable.into()));
    assert!(list.failed);
    assert_eq!(names(&list), ["$a"]);

    list.start_load(false);
    assert!(!list.failed);
}

#[test]
fn answers_about_an_earlier_load_are_dropped() {
    let mut list = list(ThreadPreviewsView::All);
    list.loaded(false, Ok((vec![root("a", 1, NOW, BOB)], None)));
    let load = list.load;
    list.loaded(false, Ok((vec![root("b", 1, NOW, BOB)], None)));

    list.done(Done::Reads {
        load,
        reads: Ok(reads(Vec::new(), None)),
    });
    list.done(Done::Latest {
        load,
        items: vec![thread_root("a-latest", NOW, None)],
    });

    assert!(list.reads.is_none() && list.latest.is_empty());
}

#[test]
fn threads_follow_their_latest_reply_and_reading_one_clears_only_that_one() {
    let (mut list, _) = listing(
        vec![
            root("newer", 1, NOW - 30, BOB),
            root("older", 3, NOW - 10, BOB),
        ],
        reads(vec![receipt("older", 2, Some("$previous"))], None),
    );
    list.flush();
    assert_eq!(names(&list), ["$older", "$newer"]);
    assert_eq!(unread(&list), [("$newer", true, 1), ("$older", false, 2)]);

    list.mark_read(event("older"), Some((event("older-latest"), NOW - 10)));
    list.flush();
    assert_eq!(unread(&list), [("$newer", true, 1)]);
    assert_eq!(names(&list), ["$older", "$newer"]);
}

#[test]
fn an_older_mark_does_not_undo_a_newer_one() {
    let (mut list, _) = listing(
        vec![root("a", 3, NOW - 10, BOB)],
        reads(vec![receipt("a", 2, Some("$previous"))], None),
    );
    list.mark_read(event("a"), None);
    list.mark_read(event("a"), Some((event("early"), NOW - 50)));

    list.flush();
    assert_eq!(unread(&list), []);
}

#[test]
fn covered_own_and_expired_threads_are_read() {
    let (mut list, _) = listing(
        vec![
            root("covered", 2, NOW - 4_000, BOB),
            root("own", 2, NOW - 1_000, ME),
            root("expired", 3, NOW - ACTIVITY_WINDOW_MS - 1, BOB),
            root("active", 2, NOW - 1_000, BOB),
        ],
        reads(
            vec![
                receipt("expired", 2, Some("$expired")),
                receipt("active", 1, Some("$previous")),
            ],
            Some(NOW - 3_000),
        ),
    );

    list.flush();
    assert_eq!(unread(&list), [("$active", false, 1)]);
}

#[test]
fn replies_are_counted_once_when_neither_the_receipt_nor_the_summary_tells() {
    let threads = vec![
        root("known", 5, NOW - 1, BOB),
        root("single", 1, NOW - 2, BOB),
        root("counted", 5, NOW - 3, BOB),
    ];
    let answer = || {
        reads(
            vec![
                receipt("known", 4, Some("$k1")),
                receipt("counted", 0, Some("$r2")),
            ],
            None,
        )
    };
    let (mut list, jobs) = listing(threads.clone(), answer());
    let [Job::Count { targets, .. }] = jobs.as_slice() else {
        panic!("one thread needs counting: {jobs:?}");
    };
    let [target] = targets.as_slice() else {
        panic!("one thread needs counting: {targets:?}");
    };
    assert_eq!(target.root, event("counted"));

    list.done(Done::Counted(vec![(target.clone(), 3)]));
    list.flush();
    assert_eq!(
        unread(&list),
        [
            ("$known", false, 4),
            ("$single", true, 1),
            ("$counted", false, 3)
        ]
    );

    list.loaded(false, Ok((threads, None)));
    let load = list.load;
    let again = list.done(Done::Reads {
        load,
        reads: Ok(answer()),
    });
    assert_eq!(again, []);
}

#[test]
fn counting_stops_at_the_receipt_an_own_reply_or_the_cutoff() {
    let reply = |event_id: &str, sender: &str, timestamp| ThreadReplyView {
        event_id: event_id.to_owned(),
        sender: sender.to_owned(),
        timestamp,
    };
    let me = OwnedUserId::try_from(ME).unwrap();
    let replies = [
        reply("$r4", BOB, 40),
        reply("$r3", BOB, 30),
        reply("$r2", ME, 20),
        reply("$r1", BOB, 10),
    ];

    assert_eq!(unread_replies(&replies, Some("$r3"), &me, 0), 1);
    assert_eq!(unread_replies(&replies, None, &me, 0), 2);
    assert_eq!(unread_replies(&replies, None, &me, 30), 1);
}

#[test]
fn latest_replies_are_read_only_as_far_as_the_previews_need_them() {
    let texted = |name: &str| {
        let mut root = root(name, 1, NOW, BOB);
        root.thread_summary.as_mut().unwrap().latest_body = Some("hi".to_owned());
        root
    };
    let roots = vec![texted("texted"), root("bare", 1, NOW, BOB)];
    let wanted = |job: Option<Job>| match job {
        Some(Job::Latest { ids, .. }) => ids,
        _ => Vec::new(),
    };

    let mut list = list(ThreadPreviewsView::None);
    list.loaded(false, Ok((roots, None)));
    assert_eq!(wanted(list.latest_job()), Vec::<OwnedEventId>::new());
    assert_eq!(
        wanted(list.set_previews(ThreadPreviewsView::Missing)),
        [event("bare-latest")]
    );
    assert!(list.set_previews(ThreadPreviewsView::Missing).is_none());
    assert_eq!(
        wanted(list.set_previews(ThreadPreviewsView::All)),
        [event("texted-latest"), event("bare-latest")]
    );
}

fn served(name: &str, at: u64) -> Value {
    json!({
        "type": "m.room.message", "event_id": format!("${name}"), "sender": BOB,
        "origin_server_ts": at,
        "content": { "msgtype": "m.text", "body": name },
        "unsigned": { "m.relations": { "m.thread": {
            "count": 1, "current_user_participated": false,
            "latest_event": {
                "event_id": format!("${name}-latest"), "type": "m.room.message",
                "sender": BOB, "origin_server_ts": at,
                "content": { "msgtype": "m.text", "body": "reply" }
            }
        } } }
    })
}

async fn sync_message(server: &MatrixMockServer, client: &Client, room_id: &RoomId, id: &str) {
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    server
        .sync_room(
            client,
            JoinedRoomBuilder::new(room_id)
                .add_timeline_event(factory.text_msg("hello").event_id(event(id))),
        )
        .await;
}

async fn listed(
    events: &mut UnboundedReceiver<CoreEvent>,
    roots: &mut Vec<TimelineItemView>,
    done: impl Fn(&[TimelineItemView], &ThreadsChange) -> bool,
) {
    next_event(events, |event| {
        let CoreEvent::ThreadsViewDiff { change, .. } = event else {
            return None;
        };
        for diff in &change.roots {
            apply_diff(roots, diff);
        }
        done(roots, &change).then_some(())
    })
    .await;
}

#[tokio::test]
async fn an_open_list_pages_on_request_and_follows_only_its_own_room() {
    let server = MatrixMockServer::new().await;
    server.mock_room_state_encryption().plain().mount().await;
    let client = server.client_builder().build().await;
    let (room, other) = (
        room_id!("!room:example.org"),
        room_id!("!other:example.org"),
    );
    server.sync_joined_room(&client, room).await;
    server.sync_joined_room(&client, other).await;
    let now = now_ms();
    let first = Mock::given(method("GET"))
        .and(path_regex("/rooms/.*/threads$"))
        .and(query_param_is_missing("from"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chunk": [served("a", now)], "next_batch": "page2"
        })))
        .mount_as_scoped(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path_regex("/rooms/.*/threads$"))
        .and(query_param("from", "page2"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({ "chunk": [served("b", now - 1_000)] })),
        )
        .mount(server.server())
        .await;
    let (core, mut events) = signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();

    let opened = session
        .subscribe_threads(room.to_owned(), ThreadPreviewsView::All)
        .await
        .unwrap();
    let subscription = opened.subscription;
    let mut roots = opened.roots;
    assert_eq!(roots.len(), 1);
    assert!(opened.status.has_more && !opened.status.loading);

    session.load_threads(subscription, true).await.unwrap();
    listed(&mut events, &mut roots, |roots, change| {
        roots.len() == 2 && !change.status.has_more
    })
    .await;

    drop(first);
    Mock::given(method("GET"))
        .and(path_regex("/rooms/.*/threads$"))
        .and(query_param_is_missing("from"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chunk": [served("c", now + 1_000), served("a", now)], "next_batch": "page2"
        })))
        .expect(1)
        .mount(server.server())
        .await;
    sync_message(&server, &client, other, "elsewhere").await;
    tokio::time::sleep(REFRESH_DELAY * 2).await;
    sync_message(&server, &client, room, "here").await;
    listed(&mut events, &mut roots, |roots, _| roots.len() == 3).await;
    assert_eq!(root_key(&roots[0]), "$c");
}

#[tokio::test]
async fn a_list_that_failed_to_open_stays_open_and_can_be_retried() {
    let server = MatrixMockServer::new().await;
    server.mock_room_state_encryption().plain().mount().await;
    let client = server.client_builder().build().await;
    let room = room_id!("!room:example.org");
    server.sync_joined_room(&client, room).await;
    let failing = Mock::given(method("GET"))
        .and(path_regex("/rooms/.*/threads$"))
        .respond_with(ResponseTemplate::new(403).set_body_json(json!({
            "errcode": "M_FORBIDDEN", "error": "no"
        })))
        .mount_as_scoped(server.server())
        .await;
    let (core, mut events) = signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();

    let opened = session
        .subscribe_threads(room.to_owned(), ThreadPreviewsView::All)
        .await
        .unwrap();
    assert!(opened.status.failed);
    assert!(
        session
            .load_threads(opened.subscription, false)
            .await
            .is_err()
    );

    drop(failing);
    Mock::given(method("GET"))
        .and(path_regex("/rooms/.*/threads$"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "chunk": [served("a", now_ms())] })),
        )
        .mount(server.server())
        .await;
    session
        .load_threads(opened.subscription, false)
        .await
        .unwrap();
    let mut roots = opened.roots;
    listed(&mut events, &mut roots, |roots, change| {
        roots.len() == 1 && !change.status.failed
    })
    .await;

    assert!(
        session
            .load_threads(SubscriptionId(9_999), false)
            .await
            .is_err()
    );
}
