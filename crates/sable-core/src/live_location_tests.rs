use matrix_sdk::ruma::room_id;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use serde_json::{Value, json};
use wiremock::matchers::{method, path_regex};
use wiremock::{Mock, ResponseTemplate};

use super::*;
use crate::test_support::{session_for, sticky_update};

const PARIS: &str = "geo:48.8584,2.2945";

fn fix(geo_uri: &str) -> Fix {
    Fix::new(geo_uri.to_owned(), now_ms()).unwrap()
}

struct Fixture {
    server: MatrixMockServer,
    room: Room,
    session: SignedIn,
}

async fn fixture(sticky: bool, encrypted: bool) -> Fixture {
    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4354", sticky)
        .ok()
        .mount()
        .await;
    let encryption = server.mock_room_state_encryption();
    if encrypted {
        encryption.encrypted().mount().await;
    } else {
        encryption.plain().mount().await;
    }
    Mock::given(method("PUT"))
        .and(path_regex(r"/send/moe\.sable\.live_location/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "event_id": "$sent" })))
        .mount(server.server())
        .await;
    let client = server.client_builder().no_server_versions().build().await;
    let session = session_for(&server, client.clone()).await;
    let room = server
        .sync_joined_room(&client, room_id!("!room:example.org"))
        .await;
    Fixture {
        server,
        room,
        session,
    }
}

impl Fixture {
    async fn start(&self, duration_ms: u32) -> Result<(), RpcError> {
        self.session
            .start_live_location(self.room.room_id().to_owned(), fix(PARIS), duration_ms)
            .await
    }

    async fn sent(&self) -> Vec<(Value, String)> {
        self.server
            .server()
            .received_requests()
            .await
            .unwrap()
            .iter()
            .filter(|request| {
                request
                    .url
                    .path()
                    .contains("/send/moe.sable.live_location/")
            })
            .map(|request| {
                (
                    request.body_json().unwrap(),
                    request.url.query().unwrap_or_default().to_owned(),
                )
            })
            .collect()
    }
}

#[tokio::test]
async fn a_share_starts_with_a_position_and_stops_with_a_bare_sticky_key() {
    let f = fixture(true, false).await;
    f.start(900_000).await.unwrap();
    f.session
        .stop_live_location(&f.room.room_id().to_owned())
        .await
        .unwrap();

    let sent = f.sent().await;
    let device = f.room.client().device_id().unwrap().to_string();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].0["org.matrix.msc3488.location"]["uri"], PARIS);
    assert_eq!(sent[0].0["timeout"], 900_000);
    assert_eq!(sent[0].0["sticky_key"], device.as_str());
    assert_eq!(
        sent[1].0,
        json!({ "msc4354_sticky_key": device, "sticky_key": device })
    );
    for (_, query) in &sent {
        assert_eq!(query, "org.matrix.msc4354.sticky_duration_ms=600000");
    }
}

#[tokio::test]
async fn a_server_without_sticky_events_never_receives_a_position() {
    let f = fixture(false, false).await;

    let error = f.start(900_000).await.unwrap_err();

    assert!(matches!(error.code, RpcCode::Unsupported));
    assert_eq!(f.sent().await, Vec::new());
}

#[tokio::test]
async fn a_share_ends_by_itself_and_then_refuses_updates() {
    let f = fixture(true, false).await;
    let room_id = f.room.room_id().to_owned();
    f.start(1_000).await.unwrap();
    assert!(
        f.session
            .update_live_location(&room_id, fix("geo:48.9,2.3"))
    );

    tokio::time::sleep(Duration::from_millis(1_500)).await;

    assert!(!f.session.update_live_location(&room_id, fix(PARIS)));
    let sent = f.sent().await;
    assert_eq!(sent.len(), 2, "the update waits for the minimum interval");
    assert!(sent[1].0.get("timeout").is_none());
}

#[tokio::test]
async fn a_plaintext_share_is_ignored_in_an_encrypted_room() {
    for (encrypted, shown) in [(false, 1), (true, 0)] {
        let f = fixture(true, encrypted).await;
        let now = now_ms();
        sticky_update(
            &f.room,
            vec![json!({
                "type": EVENT_TYPE,
                "event_id": "$share",
                "sender": "@bob:example.org",
                "origin_server_ts": now,
                "msc4354_sticky": { "duration_ms": 600_000 },
                "content": {
                    "msc4354_sticky_key": "PHONE",
                    "started_ts": now,
                    "timeout": 900_000,
                    "org.matrix.msc3488.location": { "uri": PARIS },
                    "org.matrix.msc3488.ts": now,
                },
            })],
        )
        .await;

        assert_eq!(
            f.session
                .live_locations(&f.room, &HashMap::new())
                .await
                .len(),
            shown
        );
    }
}

#[tokio::test]
async fn a_share_with_absurd_times_is_brought_back_to_the_longest_one() {
    let f = fixture(true, false).await;
    let now = now_ms();
    sticky_update(
        &f.room,
        vec![json!({
            "type": EVENT_TYPE,
            "event_id": "$share",
            "sender": "@bob:example.org",
            "origin_server_ts": now,
            "msc4354_sticky": { "duration_ms": 600_000 },
            "content": {
                "msc4354_sticky_key": "PHONE",
                "started_ts": now,
                "timeout": u64::MAX,
                "org.matrix.msc3488.location": { "uri": PARIS },
                "org.matrix.msc3488.ts": u64::MAX,
            },
        })],
    )
    .await;

    let shares = f.session.live_locations(&f.room, &HashMap::new()).await;
    assert!(shares[0].ends_at <= now_ms() + MAX_DURATION_MS);
    assert!(shares[0].updated_at <= now_ms());
}

#[tokio::test]
async fn a_share_from_before_a_restart_is_shown_until_it_is_stopped() {
    let f = fixture(true, false).await;
    let now = now_ms();
    let event = |id: &str, sent_at: u64, share: bool| {
        let mut content = json!({ "msc4354_sticky_key": "PHONE" });
        if share {
            content = json!({
                "msc4354_sticky_key": "PHONE",
                "started_ts": now,
                "timeout": 900_000,
                "org.matrix.msc3488.location": { "uri": PARIS },
                "org.matrix.msc3488.ts": now,
            });
        }
        json!({
            "type": EVENT_TYPE,
            "event_id": id,
            "sender": "@bob:example.org",
            "origin_server_ts": sent_at,
            "msc4354_sticky": { "duration_ms": 600_000 },
            "content": content,
        })
    };
    Mock::given(method("POST"))
        .and(path_regex("/sync$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "pos": "1",
            "extensions": { "org.matrix.msc4354.sticky_events": { "rooms": {
                f.room.room_id().as_str(): { "events": [
                    event("$new", now - 1_000, true),
                    event("$old", now - 2_000, false),
                ] },
            } } },
        })))
        .mount(f.server.server())
        .await;

    let recovered = recover(&f.room).await;
    assert_eq!(f.session.live_locations(&f.room, &recovered).await.len(), 1);

    sticky_update(&f.room, vec![event("$stop", now, false)]).await;
    assert_eq!(f.session.live_locations(&f.room, &recovered).await, []);
}

#[test]
fn noise_is_not_movement_but_a_sharper_position_is_sent() {
    let near = "geo:48.8587,2.2945";
    assert!(worth_sending(PARIS, near));
    assert!(!worth_sending(PARIS, &format!("{near};u=100")));
    assert!(!worth_sending(PARIS, "geo:48.85841,2.2945;u=5"));
    assert!(worth_sending(
        &format!("{PARIS};u=100"),
        &format!("{PARIS};u=5")
    ));
}
