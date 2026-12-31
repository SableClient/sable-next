use std::sync::Arc;
use std::time::Duration;

use matrix_sdk::test_utils::mocks::MatrixMockServer;
use serde_json::json;
use tokio::sync::mpsc::UnboundedReceiver;
use wiremock::matchers::{method, path_regex};
use wiremock::{Mock, MockGuard, ResponseTemplate};

use super::*;
use crate::Core;
use crate::test_support::{next_event, signed_in_core};

fn bookmark(id: &str, bookmarked_ts: u64) -> BookmarkView {
    BookmarkView {
        bookmark_id: id.to_owned(),
        room_id: "!room:example.org".to_owned(),
        event_id: format!("${id}"),
        room_name: None,
        sender: None,
        body_preview: None,
        bookmarked_ts,
    }
}

async fn serve_index(server: &MatrixMockServer, ids: &[&str]) -> MockGuard {
    Mock::given(method("GET"))
        .and(path_regex("/account_data/pl.chrome.bookmarks.index$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "bookmark_ids": ids })))
        .mount_as_scoped(server.server())
        .await
}

async fn serve_item(server: &MatrixMockServer, id: &str, bookmarked_ts: u64) {
    Mock::given(method("GET"))
        .and(path_regex(format!(
            "/account_data/pl.chrome.bookmark.{id}$"
        )))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "room_id": "!room:example.org", "event_id": format!("${id}"),
            "bookmarked_ts": bookmarked_ts,
        })))
        .expect(1)
        .mount(server.server())
        .await;
}

async fn opened(
    server: &MatrixMockServer,
) -> (
    Arc<Core>,
    UnboundedReceiver<CoreEvent>,
    SubscribeBookmarksOk,
) {
    let client = server.client_builder().build().await;
    let (core, events) = signed_in_core(server, client).await;
    let opened = core
        .signed_in()
        .unwrap()
        .subscribe_bookmarks()
        .await
        .unwrap();
    (core, events, opened)
}

async fn pushed(events: &mut UnboundedReceiver<CoreEvent>) -> Vec<BookmarkView> {
    next_event(events, |event| match event {
        CoreEvent::BookmarksViewChanged { bookmarks, .. } => Some(bookmarks),
        _ => None,
    })
    .await
}

#[tokio::test]
async fn a_bookmark_from_another_device_is_listed_and_known_ones_are_not_read_again() {
    let server = MatrixMockServer::new().await;
    serve_item(&server, "a", 1).await;
    serve_item(&server, "b", 2).await;
    let before = serve_index(&server, &["a"]).await;
    let (core, mut events, opened) = opened(&server).await;
    assert_eq!(opened.bookmarks, [bookmark("a", 1)]);

    drop(before);
    let _after = serve_index(&server, &["a", "b"]).await;
    core.signed_in()
        .unwrap()
        .signal_bookmarks(BookmarkSignal::Index);

    assert_eq!(
        pushed(&mut events).await,
        [bookmark("b", 2), bookmark("a", 1)]
    );
}

#[tokio::test]
async fn a_write_by_this_device_shows_without_reading_the_index_again() {
    let server = MatrixMockServer::new().await;
    serve_item(&server, "a", 2).await;
    let index = serve_index(&server, &["a"]).await;
    let (core, mut events, _opened) = opened(&server).await;
    let session = core.signed_in().unwrap();

    session.signal_bookmarks(BookmarkSignal::Saved(bookmark("b", 1)));
    assert_eq!(
        pushed(&mut events).await,
        [bookmark("a", 2), bookmark("b", 1)]
    );
    session.signal_bookmarks(BookmarkSignal::Removed {
        bookmark_id: "a".to_owned(),
    });
    assert_eq!(pushed(&mut events).await, [bookmark("b", 1)]);
    assert_eq!(index.received_requests().await.len(), 1);
}

#[tokio::test]
async fn a_write_that_changes_nothing_is_not_sent_again() {
    let server = MatrixMockServer::new().await;
    serve_item(&server, "a", 2).await;
    let _index = serve_index(&server, &["a"]).await;
    let (core, mut events, _opened) = opened(&server).await;
    let session = core.signed_in().unwrap();

    session.signal_bookmarks(BookmarkSignal::Saved(bookmark("a", 2)));
    session.signal_bookmarks(BookmarkSignal::Saved(bookmark("b", 1)));

    assert_eq!(
        pushed(&mut events).await,
        [bookmark("a", 2), bookmark("b", 1)]
    );
}

#[tokio::test]
async fn signals_that_were_missed_read_the_index_again() {
    let server = MatrixMockServer::new().await;
    serve_item(&server, "a", 1).await;
    serve_item(&server, "b", 2).await;
    let before = serve_index(&server, &["a"]).await;
    let (core, mut events, _opened) = opened(&server).await;
    let session = core.signed_in().unwrap();
    drop(before);
    let _after = serve_index(&server, &["a", "b"]).await;

    for _ in 0..1000 {
        session.signal_bookmarks(BookmarkSignal::Removed {
            bookmark_id: "unknown".to_owned(),
        });
    }

    assert_eq!(
        pushed(&mut events).await,
        [bookmark("b", 2), bookmark("a", 1)]
    );
}

#[tokio::test]
async fn a_failed_reload_is_repeated_once_sync_runs() {
    let server = MatrixMockServer::new().await;
    serve_item(&server, "a", 1).await;
    serve_item(&server, "b", 2).await;
    let before = serve_index(&server, &["a"]).await;
    let (core, mut events, _opened) = opened(&server).await;
    let session = core.signed_in().unwrap();
    drop(before);
    let refused = Mock::given(method("GET"))
        .and(path_regex("/account_data/pl.chrome.bookmarks.index$"))
        .respond_with(ResponseTemplate::new(403))
        .mount_as_scoped(server.server())
        .await;
    session.signal_bookmarks(BookmarkSignal::Index);
    tokio::time::timeout(Duration::from_secs(10), async {
        while refused.received_requests().await.is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    drop(refused);
    let _after = serve_index(&server, &["a", "b"]).await;

    let _sync = server
        .mock_sliding_sync()
        .error_unrecognized()
        .mount_as_scoped()
        .await;
    session.sync_service().start().await;

    assert_eq!(
        pushed(&mut events).await,
        [bookmark("b", 2), bookmark("a", 1)]
    );
    session.sync_service().stop().await;
}
