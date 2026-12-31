use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use std::time::Duration;

use hashlink::LinkedHashSet;
use matrix_sdk::Room;
use matrix_sdk::deserialized_responses::TimelineEvent;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk::timeout::timeout;
use matrix_sdk_test::event_factory::EventFactory;
use matrix_sdk_test::{JoinedRoomBuilder, User};
use ruma::events::receipt::{ReceiptThread, ReceiptType};
use ruma::push::Action;
use ruma::{
    EventId, MilliSecondsSinceUnixEpoch, OwnedEventId, RoomId, UserId, event_id, owned_event_id,
    owned_room_id, owned_user_id, room_id,
};
use serde_json::{Value, json};
use wiremock::matchers::{method, path_regex};
use wiremock::{Match, Mock, Request, ResponseTemplate};

use super::{
    Entry, InboxScope, InboxUpdate, MAX_ENTRIES, PreviewEmote, RoomReadState, UnreadScan,
    is_unread, merge, preview,
};
use crate::api::notifications::InboxFilter;
use crate::protocol::InboxItemView;
use crate::signed_in::SignedIn;
use crate::test_support::{get_match, raw, session_for};

/// A session in one room with this many unread notifications, all of them highlights.
async fn setup(notified: u64) -> (MatrixMockServer, SignedIn, Room) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    server.mock_room_state_encryption().plain().mount().await;
    let room_id = room_id!("!room:example.org");
    let room = unread_room(client.user_id().unwrap(), room_id, notified);
    let room = server.sync_room(&client, room).await;
    let session = session_for(&server, client).await;
    (server, session, room)
}

fn unread_room(me: &UserId, room_id: &RoomId, notified: u64) -> JoinedRoomBuilder {
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.member(me))
        .add_state_event(factory.member(User::Alice))
        .add_state_event(factory.power_levels())
        .set_unread_notifications_count(counts(notified, notified))
}

fn counts(notifications: u64, highlights: u64) -> Value {
    json!({"notification_count": notifications, "highlight_count": highlights})
}

fn notifying(entries: Vec<Entry>) -> Vec<InboxUpdate> {
    entries.into_iter().map(InboxUpdate::Notifies).collect()
}

async fn record(session: &SignedIn, entries: Vec<Entry>) -> usize {
    record_updates(session, notifying(entries)).await
}

async fn record_updates(session: &SignedIn, updates: Vec<InboxUpdate>) -> usize {
    session
        .record_inbox(updates, BTreeMap::new(), BTreeMap::new())
        .await
        .unwrap()
}

async fn listed(session: &SignedIn, filter: InboxFilter, with_read: bool) -> Vec<InboxItemView> {
    let (items, _) = session
        .inbox_notifications(filter, with_read, 30, InboxScope::default())
        .await
        .unwrap();
    items
}

async fn stored(session: &SignedIn) -> Vec<Entry> {
    session.stored_inbox().await.unwrap().entries
}

async fn backfill(session: &SignedIn) -> (u32, bool) {
    session.backfill_inbox(false, None).await.unwrap()
}

/// The room after our read receipt on this event.
fn receipt(
    session: &SignedIn,
    room: &Room,
    event_id: &EventId,
    thread: ReceiptThread,
    ts: Option<u32>,
) -> JoinedRoomBuilder {
    let me = session.client().user_id().unwrap();
    let factory = EventFactory::new().room(room.room_id()).sender(User::Alice);
    let receipts = factory.read_receipts();
    let receipts = match ts {
        Some(ts) => {
            let ts = Some(MilliSecondsSinceUnixEpoch(ts.into()));
            receipts.add_with_timestamp(event_id, me, ReceiptType::Read, thread, ts)
        }
        None => receipts.add(event_id, me, ReceiptType::Read, thread),
    };
    JoinedRoomBuilder::new(room.room_id()).add_receipt(receipts.into_event())
}

async fn requests_ending_in(server: &MatrixMockServer, end: &str) -> usize {
    let requests = server.server().received_requests().await.unwrap();
    requests
        .iter()
        .filter(|request| request.url.path().ends_with(end))
        .count()
}

fn message(event_id: &str, ts: u64, user: Option<&UserId>) -> Value {
    json!({"type": "m.room.message", "event_id": event_id, "room_id": "!room:example.org",
            "sender": User::Alice, "origin_server_ts": ts,
            "content": {"msgtype": "m.text", "body": "hello", "m.mentions": {"user_ids": user.into_iter().collect::<Vec<_>>()}}})
}

#[tokio::test]
async fn an_unknown_encryption_state_hides_the_inbox_preview() {
    let (_server, session, room) = setup(1).await;
    assert!(room.encryption_state().is_unknown());

    let entry = session
        .core()
        .inbox_entry(
            &room,
            &raw(&message("$message", 1, None)),
            &[Action::Notify],
        )
        .await
        .unwrap();
    assert!(entry.encrypted);
    assert!(entry.body.is_none());
}

#[tokio::test]
async fn recorded_notifications_reach_the_store_only_on_flush() {
    let (_server, session, _room) = setup(1).await;
    for (event, ts) in [("first", 100), ("second", 200)] {
        record(&session, vec![entry(event, ts)]).await;
    }
    let client = session.client();
    assert_eq!(super::load(client).await.unwrap().entries, []);

    session.flush_inbox().await;

    assert_eq!(super::load(client).await.unwrap().entries.len(), 2);
    *session.state().inbox.cache.lock().await = super::InboxCache::default();
    assert_eq!(stored(&session).await.len(), 2);
}

#[tokio::test]
async fn suspending_with_unsaved_notifications_saves_them_and_lets_sync_resume() {
    let (_server, session, _room) = setup(1).await;
    record(&session, vec![entry("first", 100)]).await;

    let cycle = async {
        session.core().update_app_active(false).await;
        session.core().update_app_active(true).await;
    };
    timeout(cycle, Duration::from_secs(5))
        .await
        .expect("suspending must not deadlock");

    let saved = super::load(session.client()).await.unwrap();
    assert_eq!(saved.entries.len(), 1);
}

#[tokio::test]
async fn suspending_during_the_first_inbox_load_does_not_deadlock() {
    let (_server, session, _room) = setup(1).await;
    let core = session.core();
    let closing = core.activity.closing_stores().await;
    let record = record(&session, vec![entry("first", 100)]);
    tokio::pin!(record);
    assert!(futures_util::poll!(record.as_mut()).is_pending());

    timeout(core.update_app_active(false), Duration::from_secs(5))
        .await
        .expect("suspending must not wait for the inbox a pending load holds");
    drop(closing);
    assert_eq!(record.await, 1);
}

#[tokio::test]
async fn highlights_keep_inbox_notifications_unread() {
    let (server, session, room) = setup(1).await;
    record(&session, vec![entry("unread", 200)]).await;
    let highlighted =
        JoinedRoomBuilder::new(room.room_id()).set_unread_notifications_count(counts(0, 1));
    server.sync_room(session.client(), highlighted).await;

    let items = listed(&session, InboxFilter::All, false).await;
    assert_eq!(items.len(), 1);
    assert!(!items[0].read);
}

#[tokio::test]
async fn a_stored_encrypted_preview_is_hidden_once_the_setting_is_off() {
    let (_server, session, _room) = setup(1).await;
    let settings = &session.core().settings;
    let secret = Entry {
        body: Some("secret".to_owned()),
        emotes: vec![blob(0)],
        encrypted: true,
        ..entry("secret", 200)
    };
    record(&session, vec![secret]).await;
    settings.notification_content.store(true, Ordering::Relaxed);

    let encrypted_content = &settings.notification_encrypted_content;
    encrypted_content.store(true, Ordering::Relaxed);
    let items = listed(&session, InboxFilter::All, false).await;
    assert_eq!(items[0].body.as_deref(), Some("secret"));
    assert_eq!(items[0].emotes.len(), 1);

    encrypted_content.store(false, Ordering::Relaxed);
    let items = listed(&session, InboxFilter::All, false).await;
    assert_eq!(items[0].body, None);
    assert_eq!(items[0].emotes, []);
}

#[tokio::test]
async fn a_direct_room_records_messages_the_push_rules_did_not_notify() {
    let (server, session, room) = setup(0).await;
    let core = session.core();
    let raw = raw(&message("$bridged", 200, None));
    assert!(core.inbox_entry(&room, &raw, &[]).await.is_none());
    let direct = EventFactory::new()
        .direct()
        .add_user(User::Alice, room.room_id());
    server
        .mock_sync()
        .ok_and_run(session.client(), |builder| {
            builder.add_global_account_data(direct);
        })
        .await;
    let entry = core.inbox_entry(&room, &raw, &[]).await.unwrap();
    assert!(entry.is_direct);
}

#[tokio::test]
async fn a_room_rule_that_notifies_every_event_records_messages_and_upgrades_but_not_state_changes()
{
    let (_server, session, room) = setup(1).await;
    let core = session.core();
    room.request_encryption_state().await.unwrap();
    core.settings
        .notification_content
        .store(true, Ordering::Relaxed);
    let state = |event_id: &str, kind: &str, content: Value| {
        json!({"type": kind, "state_key": "", "event_id": event_id,
            "sender": User::Alice, "origin_server_ts": 1, "content": content})
    };
    let record = async |event: Value| {
        core.inbox_entry(&room, &raw(&event), &[Action::Notify])
            .await
    };

    let topic = state("$topic", "m.room.topic", json!({"topic": "new"}));
    assert!(record(topic).await.is_none());
    let create = state("$create", "m.room.create", json!({"room_version": "11"}));
    assert!(record(create).await.is_none());
    assert!(record(message("$message", 1, None)).await.is_some());
    let moved = json!({"body": "moved", "replacement_room": "!new:example.org"});
    let upgrade = record(state("$upgrade", "m.room.tombstone", moved)).await;
    assert_eq!(upgrade.unwrap().body.as_deref(), Some("upgraded this room"));
}

#[tokio::test]
async fn a_thread_receipt_marks_its_replies_read_and_threads_filter_them() {
    let (server, session, room) = setup(0).await;
    let thread = ReceiptThread::Thread(owned_event_id!("$root"));
    let read = receipt(&session, &room, event_id!("$read-reply"), thread, None);
    server.sync_room(session.client(), read).await;
    get_match(&server, "/event/.*read-reply$")
        .json(message("$read-reply", 250, None))
        .await;
    let entries = vec![
        in_thread("seen", 200),
        in_thread("new", 300),
        entry("main", 100),
    ];
    record(&session, entries).await;

    let items = listed(&session, InboxFilter::Threads, true).await;
    let read: Vec<_> = items
        .iter()
        .map(|item| (item.event_id.as_str(), item.read))
        .collect();
    assert_eq!(read, [("$new", false), ("$seen", true)]);
    assert!(
        items
            .iter()
            .all(|item| item.thread_root.as_deref() == Some("$root"))
    );

    listed(&session, InboxFilter::Threads, true).await;
    assert_eq!(requests_ending_in(&server, "read-reply").await, 1);
}

#[tokio::test]
async fn a_room_receipt_reads_thread_replies_in_a_room_without_notifications() {
    let (server, session, room) = setup(0).await;
    let thread = ReceiptThread::Unthreaded;
    let read = receipt(&session, &room, event_id!("$read"), thread, None);
    server.sync_room(session.client(), read).await;
    get_match(&server, "/event/.*read$")
        .json(message("$read", 250, None))
        .await;
    record(
        &session,
        vec![in_thread("seen", 200), in_thread("new", 300)],
    )
    .await;

    let items = listed(&session, InboxFilter::All, true).await;
    let read: Vec<_> = items
        .iter()
        .map(|item| (item.event_id.as_str(), item.read))
        .collect();
    assert_eq!(read, [("$new", false), ("$seen", true)]);
}

#[tokio::test]
async fn a_main_timeline_receipt_leaves_thread_replies_unread() {
    let (server, session, room) = setup(0).await;
    let thread = ReceiptThread::Main;
    let read = receipt(&session, &room, event_id!("$read"), thread, None);
    server.sync_room(session.client(), read).await;
    get_match(&server, "/event/.*read$")
        .json(message("$read", 250, None))
        .await;
    record(&session, vec![in_thread("mention", 200)]).await;

    assert_eq!(listed(&session, InboxFilter::All, false).await.len(), 1);
}

#[tokio::test]
async fn a_mention_after_the_receipt_stays_unread_when_the_server_clears_its_counts() {
    let (server, session, room) = setup(0).await;
    let thread = ReceiptThread::Unthreaded;
    let read = receipt(&session, &room, event_id!("$read"), thread, None);
    server.sync_room(session.client(), read).await;
    get_match(&server, "/event/.*read$")
        .json(message("$read", 150, None))
        .await;
    let mention = |event: &str, ts| Entry {
        highlight: true,
        ..entry(event, ts)
    };
    let entries = vec![
        mention("seen", 100),
        mention("ping", 200),
        entry("after", 300),
    ];
    record(&session, entries).await;

    let items = listed(&session, InboxFilter::Mentions, false).await;

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].event_id, "$ping");
}

#[test]
fn an_entry_stored_before_threads_were_recorded_is_not_in_a_thread() {
    let stored = json!({"room_id": "!room:example.org", "event_id": "$old", "ts": 1,
            "sender": "@alice:example.org", "sender_name": null, "body": null,
            "highlight": false, "is_direct": false, "encrypted": false});
    let entry: Entry = serde_json::from_value(stored).unwrap();
    assert_eq!(entry.thread_root, None);
    assert!(!super::matches(&entry, InboxFilter::Threads));
}

#[tokio::test]
async fn delayed_receipt_does_not_hide_a_newer_unread_message() {
    let (server, session, room) = setup(1).await;
    let client = session.client();
    let thread = ReceiptThread::Unthreaded;
    let read = receipt(
        &session,
        &room,
        event_id!("$read"),
        thread.clone(),
        Some(300),
    );
    server
        .sync_room(client, read.set_unread_notifications_count(counts(1, 1)))
        .await;
    get_match(&server, "/event/.*read$")
        .once()
        .json(message("$read", 100, None))
        .await;
    record(&session, vec![entry("unread", 200)]).await;

    for _ in 0..2 {
        let items = listed(&session, InboxFilter::All, false).await;
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].event_id, "$unread");
        assert!(!items[0].read);
    }
    let read = receipt(&session, &room, event_id!("$unavailable"), thread, None);
    server
        .sync_room(client, read.set_unread_notifications_count(counts(0, 0)))
        .await;
    let items = listed(&session, InboxFilter::All, true).await;
    assert_eq!(items.len(), 1);
    assert!(items[0].read);
}

#[tokio::test]
async fn an_unfetchable_receipt_event_falls_back_to_the_receipt_time() {
    let (server, session, room) = setup(1).await;
    let thread = ReceiptThread::Unthreaded;
    let read = receipt(&session, &room, event_id!("$gone"), thread, Some(150))
        .set_unread_notifications_count(counts(1, 1));
    server.sync_room(session.client(), read).await;
    get_match(&server, "/event/.*gone$")
        .refuse(404, "M_NOT_FOUND")
        .await;
    record(&session, vec![entry("old", 100), entry("new", 200)]).await;

    let items = listed(&session, InboxFilter::All, false).await;

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].event_id, "$new");

    listed(&session, InboxFilter::All, false).await;
    assert_eq!(requests_ending_in(&server, "gone").await, 1);
}

/// Matches a request for the page that starts here, or for the first one.
fn page(from: Option<String>) -> impl Match {
    move |request: &Request| {
        let mut query = request.url.query_pairs();
        let asked = query.find(|(key, _)| key == "from");
        asked.map(|(_, value)| value.into_owned()) == from
    }
}

#[tokio::test]
async fn unread_backfill_resumes_after_five_empty_pages() {
    let (server, session, _room) = setup(1).await;
    let me = session.client().user_id().unwrap();
    for index in 0..6 {
        let mut event = message(
            &format!("$p{index}"),
            1000 - index,
            (index == 5).then_some(me),
        );
        if index < 5 {
            event["sender"] = json!(me);
        }
        get_match(&server, "/messages$")
            .and(page((index > 0).then(|| format!("p{index}"))))
            .once()
            .json(json!({
                "start": format!("p{index}"), "end": format!("p{}", index + 1),
                "chunk": [event], "state": []
            }))
            .await;
    }

    assert_eq!(backfill(&session).await, (0, true));
    assert_eq!(backfill(&session).await, (1, false));
    assert_eq!(backfill(&session).await, (0, false));
    let items = listed(&session, InboxFilter::All, false).await;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].event_id, "$p5");
}

#[tokio::test]
async fn backfill_fetch_errors_are_reported_and_can_be_retried() {
    let (server, session, _room) = setup(1).await;
    let denied = json!({"errcode": "M_FORBIDDEN", "error": "denied"});
    let failure = Mock::given(method("GET"))
        .and(path_regex("/messages$"))
        .respond_with(ResponseTemplate::new(403).set_body_json(denied))
        .mount_as_scoped(server.server())
        .await;
    session.backfill_inbox(false, None).await.unwrap_err();
    drop(failure);
    let retried = message("$retry", 100, session.client().user_id());
    get_match(&server, "/messages$")
        .json(json!({"start": "p0", "chunk": [retried], "state": []}))
        .await;

    assert_eq!(backfill(&session).await, (1, false));
}

#[tokio::test]
async fn unread_backfill_reaches_rooms_beyond_the_first_batch() {
    let (server, session, _room) = setup(1).await;
    let me = session.client().user_id().unwrap();
    for index in 0..6 {
        let name = if index == 0 {
            "room".to_owned()
        } else {
            format!("extra{index}")
        };
        if index > 0 {
            let room_id = RoomId::parse(format!("!{name}:example.org")).unwrap();
            let room = unread_room(me, &room_id, 1);
            server.sync_room(session.client(), room).await;
        }
        let mention = message(&format!("${name}"), 100, Some(me));
        get_match(&server, format!("/rooms/.*{name}.*?/messages$"))
            .once()
            .json(json!({"start": "p0", "chunk": [mention], "state": []}))
            .await;
    }

    assert_eq!(backfill(&session).await, (5, true));
    assert_eq!(backfill(&session).await, (1, false));
    assert_eq!(listed(&session, InboxFilter::All, false).await.len(), 6);
}

#[tokio::test]
async fn a_cached_notification_does_not_stop_backfill_before_a_missing_one() {
    let (server, session, _room) = setup(2).await;
    record(&session, vec![entry("known", 200)]).await;
    for (from, end, id, ts) in [
        (None, Some("older"), "$known", 200),
        (Some("older"), None, "$missing", 100),
    ] {
        let event = message(id, ts, session.client().user_id());
        get_match(&server, "/messages$")
            .and(page(from.map(str::to_owned)))
            .once()
            .json(json!({"start": "p0", "end": end, "chunk": [event], "state": []}))
            .await;
    }

    assert_eq!(backfill(&session).await, (1, false));
    assert_eq!(listed(&session, InboxFilter::All, false).await.len(), 2);
}

#[test]
fn a_new_head_or_read_boundary_restarts_a_completed_scan() {
    let mut scan = UnreadScan::for_room(None, 100, 1, Some(owned_event_id!("$old")));
    scan.complete = true;
    scan.from = Some("old-page".to_owned());
    for (boundary, head) in [
        (100, Some(owned_event_id!("$new"))),
        (200, scan.head.clone()),
    ] {
        let fresh = UnreadScan::for_room(Some(&scan), boundary, 1, head);
        assert!(!fresh.complete);
        assert!(fresh.from.is_none());
    }
}

fn entry(event: &str, ts: u64) -> Entry {
    Entry {
        room_id: owned_room_id!("!room:example.org"),
        event_id: OwnedEventId::try_from(format!("${event}")).unwrap(),
        ts,
        sender: owned_user_id!("@alice:example.org"),
        sender_name: None,
        body: None,
        emotes: Vec::new(),
        highlight: false,
        is_direct: false,
        encrypted: false,
        undecryptable: false,
        thread_root: None,
        reply: false,
    }
}

fn in_thread(event: &str, ts: u64) -> Entry {
    Entry {
        thread_root: Some(owned_event_id!("$root")),
        ..entry(event, ts)
    }
}

fn blob(offset: u32) -> PreviewEmote {
    PreviewEmote {
        alt: ":blob:".to_owned(),
        source: "mxc://example.org/blob".to_owned(),
        offset,
    }
}

#[test]
fn merge_skips_known_events_and_keeps_newest_first() {
    let mut entries = vec![entry("a", 10), entry("b", 30)];

    let added = merge(
        &mut entries,
        notifying(vec![entry("a", 10), entry("c", 20)]),
        &mut LinkedHashSet::new(),
    );

    assert_eq!(added, 1);
    let order: Vec<u64> = entries.iter().map(|entry| entry.ts).collect();
    assert_eq!(order, vec![30, 20, 10]);
}

#[test]
fn merge_replaces_an_undecryptable_entry_with_its_decrypted_version() {
    let stale = Entry {
        highlight: true,
        ..placeholder("a", 10)
    };
    let decrypted = Entry {
        body: Some("hello".to_owned()),
        ..entry("a", 10)
    };
    let mut entries = vec![stale];
    let mut merge = |update: Entry| {
        let changed = merge(
            &mut entries,
            notifying(vec![update]),
            &mut LinkedHashSet::new(),
        );
        (changed, entries.clone())
    };

    assert_eq!(merge(decrypted.clone()), (1, vec![decrypted.clone()]));
    assert_eq!(merge(placeholder("a", 10)), (0, vec![decrypted]));
}

fn placeholder(event: &str, ts: u64) -> Entry {
    Entry {
        undecryptable: true,
        ..entry(event, ts)
    }
}

fn redaction() -> Value {
    json!({"type": "m.room.redaction", "event_id": "$deleted", "redacts": "$message",
           "room_id": "!room:example.org", "sender": User::Alice, "origin_server_ts": 200,
           "content": {"redacts": "$message"}})
}

#[tokio::test]
async fn a_decrypted_event_that_no_longer_notifies_leaves_the_inbox() {
    let (_server, session, room) = setup(1).await;
    let inbox = &session.state().inbox;
    let changes = inbox.changes();
    record(&session, vec![placeholder("deleted", 200)]).await;
    let revision = inbox.cache.lock().await.revision;
    let redaction = TimelineEvent::from_plaintext(raw(&redaction()));

    session
        .refresh_undecryptable_inbox_entry(&room, &redaction, &[])
        .await;

    assert_eq!(stored(&session).await, []);
    assert!(inbox.cache.lock().await.revision > revision);
    assert!(changes.has_changed().unwrap());
}

#[tokio::test]
async fn a_decrypted_event_that_still_notifies_replaces_its_placeholder() {
    let (_server, session, room) = setup(1).await;
    let changes = session.state().inbox.changes();
    record(&session, vec![placeholder("message", 200)]).await;
    let decrypted = TimelineEvent::from_plaintext(raw(&message("$message", 200, None)));

    session
        .refresh_undecryptable_inbox_entry(&room, &decrypted, &[Action::Notify])
        .await;

    let entries = stored(&session).await;
    assert_eq!(entries.len(), 1);
    assert!(!entries[0].undecryptable);
    assert!(changes.has_changed().unwrap());
}

fn encrypted(event_id: &str, ts: u64) -> Value {
    json!({"type": "m.room.encrypted", "event_id": event_id, "room_id": "!room:example.org",
           "sender": User::Alice, "origin_server_ts": ts,
           "content": {"algorithm": "m.megolm.v1.aes-sha2", "ciphertext": "AwgAEnAC", "sender_key": "SENDERKEY",
                       "device_id": "DEVICE", "session_id": "SESSION"}})
}

async fn backfill_one(server: &MatrixMockServer, event: Value) {
    get_match(server, "/messages$")
        .once()
        .json(json!({"start": "p0", "chunk": [event], "state": []}))
        .await;
}

#[tokio::test]
async fn a_backfilled_deleted_encrypted_copy_removes_its_placeholder() {
    let (server, session, _room) = setup(1).await;
    record(&session, vec![placeholder("message", 200)]).await;
    let mut deleted = encrypted("$message", 200);
    deleted["content"] = json!({});
    deleted["unsigned"] = json!({"redacted_because": {
        "type": "m.room.redaction", "event_id": "$deletion", "redacts": "$message",
        "sender": User::Alice, "origin_server_ts": 300, "content": {"redacts": "$message"}
    }});
    backfill_one(&server, deleted).await;

    backfill(&session).await;

    assert_eq!(stored(&session).await, []);
}

#[test]
fn a_stale_undecryptable_copy_does_not_bring_back_a_silenced_placeholder() {
    let mut entries = vec![placeholder("a", 10)];
    let mut dropped = LinkedHashSet::new();

    let silent = vec![InboxUpdate::Silent(owned_event_id!("$a"))];
    assert_eq!(merge(&mut entries, silent, &mut dropped), 1);
    assert_eq!(entries, []);

    let stale = notifying(vec![placeholder("a", 10)]);
    assert_eq!(merge(&mut entries, stale, &mut dropped), 0);
    assert_eq!(entries, []);
}

#[test]
fn a_silent_copy_leaves_a_decrypted_entry_alone() {
    let mut entries = vec![entry("a", 10)];

    let silent = vec![InboxUpdate::Silent(owned_event_id!("$a"))];
    let changed = merge(&mut entries, silent, &mut LinkedHashSet::new());

    assert_eq!(changed, 0);
    assert_eq!(entries, vec![entry("a", 10)]);
}

#[tokio::test]
async fn a_backfilled_redacted_copy_removes_a_decrypted_entry() {
    let (server, session, _room) = setup(1).await;
    record(&session, vec![entry("message", 200)]).await;
    let redacted = json!({
        "type": "m.room.message", "event_id": "$message", "room_id": "!room:example.org",
        "sender": User::Alice, "origin_server_ts": 200, "content": {},
        "unsigned": {"redacted_because": live_redaction()}
    });
    backfill_one(&server, redacted).await;

    assert_eq!(backfill(&session).await, (1, false));
    assert_eq!(stored(&session).await, []);
}

fn live_redaction() -> Value {
    json!({"type": "m.room.redaction", "event_id": "$redaction", "sender": User::Alice,
           "origin_server_ts": 300, "redacts": "$message", "content": {"redacts": "$message"}})
}

#[tokio::test]
async fn a_live_redaction_removes_the_entry_it_deletes() {
    let (server, session, room) = setup(1).await;
    let changes = session.state().inbox.changes();
    record(&session, vec![entry("message", 200)]).await;
    session.watch_inbox_redactions();

    let redacted =
        JoinedRoomBuilder::new(room.room_id()).add_timeline_event(raw(&live_redaction()));
    server.sync_room(session.client(), redacted).await;

    assert_eq!(stored(&session).await, []);
    assert!(changes.has_changed().unwrap());
}

#[test]
fn a_redacted_copy_removes_a_decrypted_entry_for_good() {
    let mut entries = vec![entry("a", 10)];
    let mut dropped = LinkedHashSet::new();

    let redacted = vec![InboxUpdate::Redacted(owned_event_id!("$a"))];
    assert_eq!(merge(&mut entries, redacted, &mut dropped), 1);
    let copy = notifying(vec![entry("a", 10)]);
    assert_eq!(merge(&mut entries, copy, &mut dropped), 0);
    assert_eq!(entries, []);
}

#[tokio::test]
async fn a_deletion_recorded_first_keeps_a_later_copy_of_its_event_out() {
    let (_server, session, _room) = setup(1).await;
    let deletion = InboxUpdate::Redacted(owned_event_id!("$message"));
    record_updates(&session, vec![deletion]).await;

    let added = record(&session, vec![entry("message", 200)]).await;

    assert_eq!(added, 0);
    assert_eq!(stored(&session).await, []);
}

#[test]
fn merge_drops_the_oldest_past_the_cap() {
    let mut entries: Vec<Entry> = (0..MAX_ENTRIES as u64)
        .map(|index| entry(&format!("e{index}"), index + 1))
        .collect();

    merge(
        &mut entries,
        notifying(vec![entry("newest", u64::MAX)]),
        &mut LinkedHashSet::new(),
    );

    assert_eq!(entries.len(), MAX_ENTRIES);
    assert_eq!(entries.first().map(|entry| entry.ts), Some(u64::MAX));
    assert!(entries.iter().all(|entry| entry.ts != 1));
}

#[test]
fn unread_stops_at_the_receipt_and_the_server_count() {
    let mut state = RoomReadState {
        receipt_ts: 15,
        remaining: 1,
    };

    assert!(is_unread(&entry("new", 30), &mut state));
    assert!(!is_unread(&entry("newer-than-receipt", 20), &mut state));
    assert!(!is_unread(&entry("old", 10), &mut state));
}

#[test]
fn previews_are_truncated_on_whole_grapheme_clusters() {
    let lead = "a".repeat(super::PREVIEW_LIMIT - 1);

    assert_eq!(preview(format!("{lead}🇫🇷🇫🇷")), format!("{lead}…"));
}

#[tokio::test]
async fn logging_out_while_suspended_with_unsaved_notifications_finishes() {
    let (_server, session, _room) = setup(1).await;
    let core = session.core();
    record(&session, vec![entry("first", 100)]).await;
    *core.accounts.lock().await = Some(crate::session::AccountRegistry::empty());
    core.activity.close_stores_when_suspended();
    core.update_app_active(false).await;
    session.state().inbox.cache.lock().await.revision += 1;

    timeout(Box::pin(core.logout()), Duration::from_secs(15))
        .await
        .expect("a logout while the stores are closed must not wait for them")
        .unwrap();
}

#[test]
fn a_truncated_preview_keeps_only_the_emotes_still_whole() {
    let tf = |offset| PreviewEmote {
        alt: "tf".to_owned(),
        source: "mxc://x/tf".to_owned(),
        offset,
    };
    let limit = u32::try_from(super::PREVIEW_LIMIT).unwrap();
    let body = format!("{} tf tf", "a".repeat(super::PREVIEW_LIMIT - 5));
    let (text, emotes) = super::preview_with_emotes(body, vec![tf(limit - 4), tf(limit - 1)]);
    assert!(text.ends_with(" tf t…"));
    assert_eq!(emotes, [tf(limit - 4)]);
    assert_eq!(
        super::preview_with_emotes("hi tf".to_owned(), vec![tf(3)]),
        ("hi tf".to_owned(), vec![tf(3)])
    );
}

#[test]
fn a_stored_entry_drops_emotes_from_before_offsets() {
    let mut stored = serde_json::to_value(Entry {
        emotes: vec![blob(3)],
        ..entry("e", 1)
    })
    .unwrap();
    let placed: Entry = serde_json::from_value(stored.clone()).unwrap();
    assert_eq!(placed.emotes.len(), 1);
    stored["emotes"][0]
        .as_object_mut()
        .unwrap()
        .remove("offset");
    let legacy: Entry = serde_json::from_value(stored).unwrap();
    assert_eq!(legacy.emotes, Vec::new());
}
