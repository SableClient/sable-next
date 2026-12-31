use std::sync::Arc;
use std::time::Duration;

use matrix_sdk::send_queue::LocalEchoContent;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk_ui::sync_service::SyncService;
use ruma::serde::Raw;
use ruma::{OwnedEventId, OwnedUserId, RoomId};
use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedReceiver;
use wiremock::matchers::{method, path, path_regex};
use wiremock::{Match, Mock, MockBuilder, MockServer, Respond, ResponseTemplate, Times};

use crate::protocol::{
    CoreEvent, MentionView, ThreadSummaryView, TimelineItemContentView, TimelineItemView,
};
use crate::session::Session;
use crate::store::MemorySessionStore;
use crate::{Core, SignedIn};

pub(crate) fn raw<T>(event: &impl Serialize) -> Raw<T> {
    Raw::new(event).unwrap().cast_unchecked()
}

/// One endpoint of the fake server. The last call sets the answer.
pub(crate) struct Endpoint<'a> {
    server: &'a MockServer,
    mock: MockBuilder,
    times: Times,
}

pub(crate) trait FakeServer {
    fn mocks(&self) -> &MockServer;
}

impl FakeServer for MockServer {
    fn mocks(&self) -> &MockServer {
        self
    }
}

impl FakeServer for MatrixMockServer {
    fn mocks(&self) -> &MockServer {
        self.server()
    }
}

impl<T: FakeServer> FakeServer for &T {
    fn mocks(&self) -> &MockServer {
        (*self).mocks()
    }
}

fn endpoint<'a>(
    server: &'a impl FakeServer,
    verb: &str,
    matcher: impl Match + 'static,
) -> Endpoint<'a> {
    Endpoint {
        server: server.mocks(),
        mock: Mock::given(method(verb)).and(matcher),
        times: (..).into(),
    }
}

pub(crate) fn get(server: &impl FakeServer, at: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "GET", path(at))
}

pub(crate) fn get_match(server: &impl FakeServer, pattern: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "GET", path_regex(pattern))
}

pub(crate) fn put(server: &impl FakeServer, at: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "PUT", path(at))
}

pub(crate) fn put_match(server: &impl FakeServer, pattern: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "PUT", path_regex(pattern))
}

pub(crate) fn post(server: &impl FakeServer, at: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "POST", path(at))
}

pub(crate) fn post_match(server: &impl FakeServer, pattern: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "POST", path_regex(pattern))
}

impl Endpoint<'_> {
    pub(crate) fn and(self, matcher: impl Match + 'static) -> Self {
        let mock = self.mock.and(matcher);
        Self { mock, ..self }
    }

    pub(crate) fn once(self) -> Self {
        self.times(1)
    }

    pub(crate) fn times(self, times: impl Into<Times>) -> Self {
        let times = times.into();
        Self { times, ..self }
    }

    pub(crate) async fn with(self, answer: impl Respond + 'static) {
        self.mock
            .respond_with(answer)
            .expect(self.times)
            .mount(self.server)
            .await;
    }

    pub(crate) async fn json(self, body: impl Serialize) {
        self.with(ResponseTemplate::new(200).set_body_json(body))
            .await;
    }

    pub(crate) async fn refuse(self, status: u16, errcode: &str) {
        let body = json!({ "errcode": errcode, "error": errcode });
        self.with(ResponseTemplate::new(status).set_body_json(body))
            .await;
    }
}

/// A client that joined these rooms, none of them encrypted.
pub(crate) async fn joined_client(
    server: &MatrixMockServer,
    rooms: &[&RoomId],
) -> matrix_sdk::Client {
    let client = server.client_builder().build().await;
    for room in rooms {
        server.sync_joined_room(&client, *room).await;
    }
    server.mock_room_state_encryption().plain().mount().await;
    client
}

pub(crate) fn message(id: &str, sender: &str, ts: u64, content: Value) -> Value {
    let mut event = json!({
        "type": "m.room.message", "event_id": id, "sender": sender, "origin_server_ts": ts,
    });
    event["content"] = content;
    event
}

/// An edit of `target`.
pub(crate) fn replacement(
    id: &str,
    sender: &str,
    ts: u64,
    target: &str,
    new_content: Value,
) -> Value {
    let mut content = json!({
        "msgtype": "m.text", "body": "* fallback",
        "m.relates_to": { "rel_type": "m.replace", "event_id": target },
    });
    content["m.new_content"] = new_content;
    message(id, sender, ts, content)
}

/// Lets the server answer for one message and its edits.
pub(crate) async fn serve_message(
    server: &MatrixMockServer,
    room: &RoomId,
    message: Value,
    edits: &[Value],
) {
    let id = message["event_id"].as_str().unwrap().to_owned();
    let in_room = |mut event: Value| {
        event["room_id"] = json!(room);
        event
    };
    let edits: Vec<_> = edits.iter().cloned().map(in_room).collect();
    for (endpoint, body) in [
        (format!("v3/rooms/{room}/event/{id}"), in_room(message)),
        (
            format!("v1/rooms/{room}/relations/{id}/m.replace"),
            json!({ "chunk": edits }),
        ),
    ] {
        Mock::given(method("GET"))
            .and(path(format!("/_matrix/client/{endpoint}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(body))
            .mount(server.server())
            .await;
    }
}

/// The body of the first request to a path containing `endpoint`, once it came.
pub(crate) async fn sent(server: &MatrixMockServer, endpoint: &str) -> Value {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let requests = server.server().received_requests().await.unwrap();
            if let Some(request) = requests
                .iter()
                .find(|request| request.url.path().contains(endpoint))
            {
                break request.body_json().unwrap();
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the request never came")
}

/// The contents waiting in a room's send queue.
pub(crate) async fn queued(room: &matrix_sdk::Room) -> Vec<Value> {
    let (echoes, _updates) = room.send_queue().subscribe().await.unwrap();
    echoes
        .iter()
        .map(|echo| {
            let LocalEchoContent::Event {
                serialized_event, ..
            } = &echo.content
            else {
                panic!("expected a queued message")
            };
            serialized_event.raw().0.deserialize_as_unchecked().unwrap()
        })
        .collect()
}

pub(crate) async fn sticky_update(room: &matrix_sdk::Room, events: Vec<Value>) {
    use ruma::api::client::sync::sync_events::msc4186 as v5;
    let mut response = v5::Response::new("sticky".to_owned());
    let mut sticky = v5::response::StickyEventsRoom::default();
    sticky.events = events.iter().map(raw).collect();
    response
        .extensions
        .sticky_events
        .rooms
        .insert(room.room_id().to_owned(), sticky);
    room.client()
        .process_sliding_sync_test_helper(
            &response,
            &matrix_sdk_base::RequestedRequiredStates::default(),
        )
        .await
        .unwrap();
}

pub(crate) async fn sliding_timeline(room: &matrix_sdk::Room, events: Vec<Value>) {
    use ruma::api::client::sync::sync_events::msc4186 as v5;
    let mut response = v5::Response::new("timeline".to_owned());
    let mut joined = v5::response::Room::new();
    joined.timeline = events.iter().map(raw).collect();
    response.rooms.insert(room.room_id().to_owned(), joined);
    room.client()
        .process_sliding_sync_test_helper(
            &response,
            &matrix_sdk_base::RequestedRequiredStates::default(),
        )
        .await
        .unwrap();
}

pub(crate) async fn next_event<T>(
    events: &mut UnboundedReceiver<CoreEvent>,
    mut wanted: impl FnMut(CoreEvent) -> Option<T>,
) -> T {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if let Some(found) = wanted(events.recv().await.expect("core events closed")) {
                return found;
            }
        }
    })
    .await
    .expect("the event never came")
}

pub(crate) async fn signed_in_core(
    server: &MatrixMockServer,
    client: matrix_sdk::Client,
) -> (Arc<Core>, UnboundedReceiver<CoreEvent>) {
    let (core, events) = Core::new("test", Box::new(MemorySessionStore::default()));
    sign_in(&core, server, client).await;
    (core, events)
}

pub(crate) async fn sign_in(core: &Core, server: &MatrixMockServer, client: matrix_sdk::Client) {
    set_session(
        core,
        Some(Session {
            account_id: "test".to_owned(),
            homeserver: server.server().uri(),
            state: Arc::default(),
            sync_service: Arc::new(SyncService::builder(client.clone()).build().await.unwrap()),
            client,
        }),
    );
}

#[cfg(not(target_family = "wasm"))]
pub(crate) async fn wait_until_retired(core: &Core, account_id: &str) {
    tokio::time::timeout(Duration::from_secs(5), async {
        while core
            .accounts()
            .await
            .unwrap()
            .accounts
            .iter()
            .any(|account| account.account_id == account_id)
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the replaced sign-in is retired");
}

#[derive(Clone, Default)]
pub(crate) struct TestWriter(pub(crate) Arc<parking_lot::Mutex<Vec<u8>>>);

impl std::io::Write for TestWriter {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().write(bytes)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.0.lock().flush()
    }
}

#[cfg(not(target_family = "wasm"))]
pub(crate) fn plant_tokens_sealed_with_another_key(
    base: &std::path::Path,
    account_id: &str,
    device_id: &str,
    tokens: &matrix_sdk::SessionTokens,
) {
    let other = tempfile::tempdir().unwrap();
    crate::credentials::LoginTokens::new(other.path())
        .save(account_id, device_id, tokens)
        .unwrap();
    let foreign = std::fs::read_dir(other.path().join("login-tokens"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.extension()
                .is_some_and(|extension| extension == "tokens")
        })
        .unwrap();
    std::fs::copy(
        &foreign,
        base.join("login-tokens").join(foreign.file_name().unwrap()),
    )
    .unwrap();
}

#[cfg(not(target_family = "wasm"))]
pub(crate) fn watch_for_deadlocks() {
    static WATCHER: std::sync::Once = std::sync::Once::new();
    WATCHER.call_once(|| {
        std::thread::Builder::new()
            .name("deadlock-watcher".to_owned())
            .spawn(|| {
                loop {
                    std::thread::sleep(Duration::from_secs(1));
                    let deadlocks = parking_lot::deadlock::check_deadlock();
                    if deadlocks.is_empty() {
                        continue;
                    }
                    for (index, threads) in deadlocks.iter().enumerate() {
                        eprintln!("deadlock #{index}");
                        for thread in threads {
                            eprintln!("thread {:?}\n{:?}", thread.thread_id(), thread.backtrace());
                        }
                    }
                    std::process::abort();
                }
            })
            .expect("the deadlock watcher starts");
    });
}

pub(crate) async fn session_for(server: &MatrixMockServer, client: matrix_sdk::Client) -> SignedIn {
    let (core, _events) = signed_in_core(server, client).await;
    core.signed_in().unwrap()
}

#[expect(
    clippy::disallowed_methods,
    reason = "tests publish sessions without running a sign-in"
)]
pub(crate) fn set_session(core: &Core, session: Option<Session>) {
    if let Some(session) = &session {
        session.state.generation.store(
            core.lifecycle.current(),
            std::sync::atomic::Ordering::SeqCst,
        );
    }
    *core.session.write() = session;
}

#[expect(
    clippy::disallowed_methods,
    reason = "tests inspect whichever session is current"
)]
pub(crate) fn current_state(core: &Core) -> Option<Arc<crate::SessionState>> {
    core.session.current(|session| session.state.clone())
}
pub(crate) fn thread_root(
    name: &str,
    timestamp: u64,
    summary: impl Into<Option<ThreadSummaryView>>,
) -> TimelineItemView {
    let content = TimelineItemContentView::Message {
        body: name.to_owned(),
        html: name.to_owned(),
        msgtype: crate::protocol::MessageKind::Text,
        edited: false,
        jumbo: None,
    };
    TimelineItemView {
        id: name.to_owned(),
        row: content.row_kind(),
        forwardable: content.forwardable(),
        redactable: content.redactable(),
        visibility: content.visibility(),
        event_id: OwnedEventId::try_from(format!("${name}")).ok(),
        transaction_id: None,
        send_state: None,
        sender: OwnedUserId::try_from("@bob:example.org").ok(),
        sender_name: None,
        sender_avatar: None,
        timestamp,
        content,
        in_reply_to: None,
        thread_root: None,
        thread_summary: summary.into(),
        reactions: Vec::new(),
        is_own: false,
        read_by: Vec::new(),
        read_timestamps: std::collections::BTreeMap::new(),
        per_message_profile: None,
        bundled_link_previews: Vec::new(),
        link_previews_removed: None,
        mention: MentionView::None,
        forwarded: None,
        forum_title: None,
        shield: None,
        shared_by: None,
        redacted_on_ban: None,
    }
}

pub(crate) fn thread_summary(
    replies: u32,
    latest: u64,
    sender: &str,
    participated: bool,
) -> ThreadSummaryView {
    ThreadSummaryView {
        num_replies: replies,
        latest_event_id: Some("$latest".to_owned()),
        latest_timestamp: Some(latest),
        latest_sender: Some(sender.to_owned()),
        current_user_participated: Some(participated),
        latest_body: None,
        latest_fallback: None,
        latest_emotes: Vec::new(),
    }
}
