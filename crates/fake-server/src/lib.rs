//! A fake homeserver's answers in one line each, for tests.

pub mod store_reads;

use matrix_sdk::test_utils::mocks::MatrixMockServer;
use ruma::RoomId;
use ruma::serde::Raw;
use serde::Serialize;
use serde_json::json;
use wiremock::matchers::{method, path, path_regex};
use wiremock::{Match, Mock, MockBuilder, MockServer, Respond, ResponseTemplate, Times};

/// # Panics
///
/// When the event does not serialize.
#[expect(clippy::unwrap_used, reason = "only used in tests")]
#[must_use]
pub fn raw<T>(event: &impl Serialize) -> Raw<T> {
    Raw::new(event).unwrap().cast_unchecked()
}

/// One endpoint of the fake server. The last call sets the answer.
pub struct Endpoint<'a> {
    server: &'a MockServer,
    mock: MockBuilder,
    times: Times,
}

pub trait FakeServer {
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

pub fn get(server: &impl FakeServer, at: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "GET", path(at))
}

pub fn get_match(server: &impl FakeServer, pattern: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "GET", path_regex(pattern))
}

pub fn put(server: &impl FakeServer, at: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "PUT", path(at))
}

pub fn put_match(server: &impl FakeServer, pattern: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "PUT", path_regex(pattern))
}

pub fn post(server: &impl FakeServer, at: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "POST", path(at))
}

pub fn post_match(server: &impl FakeServer, pattern: impl Into<String>) -> Endpoint<'_> {
    endpoint(server, "POST", path_regex(pattern))
}

impl Endpoint<'_> {
    #[must_use]
    pub fn and(self, matcher: impl Match + 'static) -> Self {
        let mock = self.mock.and(matcher);
        Self { mock, ..self }
    }

    #[must_use]
    pub fn once(self) -> Self {
        self.times(1)
    }

    #[must_use]
    pub fn times(self, times: impl Into<Times>) -> Self {
        let times = times.into();
        Self { times, ..self }
    }

    pub async fn with(self, answer: impl Respond + 'static) {
        self.mock
            .respond_with(answer)
            .expect(self.times)
            .mount(self.server)
            .await;
    }

    pub async fn json(self, body: impl Serialize) {
        self.with(ResponseTemplate::new(200).set_body_json(body))
            .await;
    }

    pub async fn refuse(self, status: u16, errcode: &str) {
        let body = json!({ "errcode": errcode, "error": errcode });
        self.with(ResponseTemplate::new(status).set_body_json(body))
            .await;
    }
}

/// A client that joined these rooms, none of them encrypted.
pub async fn joined_client(server: &MatrixMockServer, rooms: &[&RoomId]) -> matrix_sdk::Client {
    let client = server.client_builder().build().await;
    for room in rooms {
        server.sync_joined_room(&client, *room).await;
    }
    server.mock_room_state_encryption().plain().mount().await;
    client
}
