use matrix_sdk::ruma::{EventId, event_id, room_id, user_id};
use matrix_sdk::test_utils::mocks::{MatrixMockServer, RoomMessagesResponseTemplate};
use matrix_sdk_test::{JoinedRoomBuilder, async_test, event_factory::EventFactory};
use std::time::Duration;

use super::{in_room, reingest_whole_room};
use crate::search::crawl::{CrawlBatch, CrawlOutcome};
use crate::search::{MessageIndex, START_HOLD, START_QUIET};

async fn wait_for_hits(
    core: &std::sync::Arc<crate::Core>,
    room_id: &ruma::OwnedRoomId,
    query: &str,
    count: usize,
) {
    let session = core.signed_in().unwrap();
    tokio::time::timeout(Duration::from_secs(10), async {
        while in_room(
            &*session.state().search.index.lock().await,
            room_id,
            query,
            count + 1,
            0,
        )
        .len()
            != count
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("search index caught up");
}

#[async_test]
async fn test_startup_indexing_waits_for_sync_and_the_users_own_work() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let (core, _events) = crate::Core::new(
        "search-quiet-start",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client).await;
    let session = core.signed_in().unwrap();
    let waited = async |fresh: bool| {
        core.sync_fresh
            .store(fresh, std::sync::atomic::Ordering::Relaxed);
        let start = tokio::time::Instant::now();
        session.wait_for_quiet_start().await;
        start.elapsed().as_secs()
    };
    tokio::time::pause();

    assert_eq!(waited(true).await, START_QUIET.as_secs());
    assert_eq!(waited(false).await, START_HOLD.as_secs());
    let _foreground = core.begin_foreground_work();
    assert_eq!(waited(true).await, START_HOLD.as_secs());
}

#[async_test]
async fn test_search_watcher_indexes_once_the_users_own_work_is_done() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!waiting:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"));
    let message = |text: &str, event_id: &EventId| {
        JoinedRoomBuilder::new(&room_id)
            .add_timeline_event(factory.text_msg(text).event_id(event_id))
    };
    server
        .sync_room(&client, message("first", event_id!("$first")))
        .await;
    let (core, _events) = crate::Core::new(
        "search-foreground",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    core.settings
        .search_crawler_enabled
        .store(false, std::sync::atomic::Ordering::Relaxed);
    core.sync_fresh
        .store(true, std::sync::atomic::Ordering::Relaxed);
    let directory = tempfile::tempdir().unwrap();
    session.watch_search_index(directory.path().to_str().unwrap());
    wait_for_hits(&core, &room_id, "first", 1).await;

    let opening = core.begin_foreground_work();
    server
        .sync_room(&client, message("second", event_id!("$second")))
        .await;
    server
        .sync_room(&client, message("third", event_id!("$third")))
        .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    wait_for_hits(&core, &room_id, "second", 0).await;

    drop(opening);
    wait_for_hits(&core, &room_id, "second", 1).await;
    wait_for_hits(&core, &room_id, "third", 1).await;
    session.state().session_tasks.lock().clear();
}

#[async_test]
async fn test_search_watcher_releases_paginated_room_cache() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!retention:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"));
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous")
                .add_timeline_event(factory.text_msg("latest").event_id(event_id!("$latest"))),
        )
        .await;
    let (cache, _handles) = client.event_cache().unwrap().room(&room_id).await.unwrap();
    let (_, foreground) = cache.subscribe().await.unwrap();
    let (core, _events) = crate::Core::new(
        "search-retention",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    core.settings
        .search_crawler_enabled
        .store(false, std::sync::atomic::Ordering::Relaxed);
    core.sync_fresh
        .store(true, std::sync::atomic::Ordering::Relaxed);
    let directory = tempfile::tempdir().unwrap();
    session.watch_search_index(directory.path().to_str().unwrap());
    wait_for_hits(&core, &room_id, "latest", 1).await;

    let history = (0..300)
        .map(|index| {
            factory
                .text_msg("archaeology")
                .event_id(EventId::parse(format!("$history{index}")).unwrap())
        })
        .collect();
    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(history))
        .mock_once()
        .mount()
        .await;
    cache.pagination().run_backwards_once(300).await.unwrap();
    wait_for_hits(&core, &room_id, "archaeology", 300).await;
    let loaded = cache.events().await.unwrap().len();
    assert_eq!(loaded, 301);
    drop(foreground);
    tokio::time::timeout(Duration::from_secs(5), async {
        while cache.events().await.unwrap().len() >= loaded {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("search must not pin the paginated SDK cache");
    assert_eq!(
        in_room(
            &*session.state().search.index.lock().await,
            &room_id,
            "archaeology",
            400,
            0
        )
        .len(),
        300
    );

    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id).add_timeline_event(
                factory
                    .text_msg("subsequent")
                    .event_id(event_id!("$subsequent")),
            ),
        )
        .await;
    wait_for_hits(&core, &room_id, "subsequent", 1).await;
    session.state().session_tasks.lock().clear();
}

#[async_test]
async fn test_back_pagination_reaches_the_index_and_notifies_it() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let room_id = room_id!("!backfill:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"));

    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous")
                .add_timeline_event(
                    factory
                        .text_msg("latest deploy")
                        .event_id(event_id!("$latest")),
                ),
        )
        .await;

    let (cache, _drop) = client
        .event_cache()
        .unwrap()
        .room(&room_id)
        .await
        .expect("room event cache");

    let index = MessageIndex::new();
    reingest_whole_room(&index, &cache, &room_id).await;
    assert!(
        in_room(&index, &room_id, "archaeology", 10, 0).is_empty(),
        "the older message is not in the cache yet"
    );

    let mut updates = client
        .event_cache()
        .unwrap()
        .subscribe_to_room_generic_updates();

    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(vec![
            factory
                .text_msg("older archaeology")
                .event_id(event_id!("$older")),
        ]))
        .mock_once()
        .mount()
        .await;

    let timeline = crate::timelines::build_room_timeline(
        &room,
        &crate::api::timeline::TimelineFocusView::Live,
        false,
    )
    .await
    .expect("timeline");
    timeline.paginate_backwards(10).await.expect("paginate");

    let notified = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if let Ok(update) = updates.recv().await
                && update.room_id == room_id
            {
                return true;
            }
        }
    })
    .await
    .unwrap_or(false);
    assert!(notified, "back-pagination must wake the indexer");

    reingest_whole_room(&index, &cache, &room_id).await;

    let hits = in_room(&index, &room_id, "archaeology", 10, 0);
    assert_eq!(hits.len(), 1, "the backfilled message must be searchable");
    assert_eq!(hits[0].event_id, event_id!("$older"));
}

#[async_test]
async fn test_the_crawler_deepens_a_room_and_records_reaching_its_start() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let room_id = room_id!("!crawl:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"))
        .server_ts(crate::search::now_ms());

    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous")
                .add_timeline_event(
                    factory
                        .text_msg("latest deploy")
                        .event_id(event_id!("$latest")),
                ),
        )
        .await;

    let (core, _events) = crate::Core::new(
        "search-crawl",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.prime_persisted_rooms().await;
    assert!(
        in_room(
            &*session.state().search.index.lock().await,
            &room_id,
            "archaeology",
            10,
            0
        )
        .is_empty(),
        "nothing has paged back to the older message yet"
    );

    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(vec![
            factory
                .text_msg("older archaeology")
                .event_id(event_id!("$older")),
        ]))
        .mock_once()
        .mount()
        .await;

    let reached_start = session.crawl_once(&room_id).await.expect("crawl one batch");

    let hits = in_room(
        &*session.state().search.index.lock().await,
        &room_id,
        "archaeology",
        10,
        0,
    );
    assert_eq!(hits.len(), 1, "the crawler must index what it paginated");
    assert_eq!(hits[0].event_id, event_id!("$older"));
    assert!(matches!(
        reached_start,
        CrawlOutcome::Batch(CrawlBatch {
            reached_start: true,
            ..
        })
    ));

    drop(room);
}

#[async_test]
async fn test_an_empty_page_with_a_next_token_does_not_end_the_crawl() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!empty-page:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"))
        .server_ts(crate::search::now_ms());

    server.mock_room_state_encryption().plain().mount().await;
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous")
                .add_timeline_event(factory.text_msg("latest").event_id(event_id!("$latest"))),
        )
        .await;
    let (core, _events) = crate::test_support::signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();

    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().end_token("page-two"))
        .mock_once()
        .mount()
        .await;
    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(vec![
            factory
                .text_msg("older archaeology")
                .event_id(event_id!("$older")),
        ]))
        .mock_once()
        .mount()
        .await;

    let empty = session
        .crawl_once(&room_id)
        .await
        .expect("crawl empty page");
    assert!(matches!(
        empty,
        CrawlOutcome::Batch(CrawlBatch {
            reached_start: false,
            ..
        })
    ));
    assert!(session.state().search.crawl.lock().has_token(&room_id));

    let last = session.crawl_once(&room_id).await.expect("crawl next page");
    assert!(matches!(
        last,
        CrawlOutcome::Batch(CrawlBatch {
            reached_start: true,
            exhausted: true,
            ..
        })
    ));
    let hits = in_room(
        &*session.state().search.index.lock().await,
        &room_id,
        "archaeology",
        10,
        0,
    );
    assert_eq!(hits.len(), 1);
}

#[async_test]
async fn test_a_restored_room_does_not_charge_the_crawl_budget_again() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let room_id = room_id!("!budget:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"));

    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id).add_timeline_event(
                factory
                    .text_msg("crawled archaeology")
                    .event_id(event_id!("$crawled")),
            ),
        )
        .await;

    let (core, _events) = crate::Core::new(
        "search-budget",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let store_id = directory.path().to_str().unwrap();
    session.open_search_index(store_id).await;
    session.prime_persisted_rooms().await;

    let (cache, _drop_handles) = client
        .event_cache()
        .unwrap()
        .room(&room_id)
        .await
        .expect("room event cache");
    let events = cache.events().await.expect("cached events");
    let rules = room.clone_info().room_version_rules_or_default().redaction;

    let virgin = MessageIndex::new()
        .ingest(&room_id, events.clone(), &cache, &rules)
        .await;
    assert!(virgin > 0, "an unseen batch must cost the budget something");

    let (restored, _restored_events) = crate::Core::new(
        "search-budget-restored",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&restored, &server, client.clone()).await;
    let restored_session = restored.signed_in().unwrap();
    drop(core);
    restored_session.open_search_index(store_id).await;

    let session_state = restored_session.state();
    let fresh = session_state
        .search
        .index
        .lock()
        .await
        .ingest(&room_id, events, &cache, &rules)
        .await;
    assert_eq!(
        fresh, 0,
        "re-reading persisted events must not spend the crawl budget"
    );

    drop(room);
}

#[async_test]
async fn test_a_failed_room_reports_partial_not_complete() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let room_id = room_id!("!failed:localhost").to_owned();
    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id).add_timeline_event(
                EventFactory::new()
                    .room(&room_id)
                    .sender(user_id!("@kris:localhost"))
                    .text_msg("latest deploy")
                    .event_id(event_id!("$latest")),
            ),
        )
        .await;

    let (core, _events) = crate::Core::new(
        "search-coverage-partial",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.prime_persisted_rooms().await;
    session.state().search.crawl.lock().fail(room_id);

    let coverage = session.search_coverage().await;
    assert_eq!(
        coverage.state,
        crate::protocol::SearchCoverageState::Partial,
        "a room whose pagination errored must not be reported as fully indexed"
    );
    assert_eq!(coverage.rooms_failed, 1);
    assert_eq!(coverage.rooms_pending, 0);

    drop(room);
}

#[async_test]
async fn test_a_room_walked_to_its_start_reports_complete() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let room_id = room_id!("!walked:localhost").to_owned();
    let factory = EventFactory::new()
        .room(&room_id)
        .sender(user_id!("@kris:localhost"))
        .server_ts(crate::search::now_ms());

    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous")
                .add_timeline_event(
                    factory
                        .text_msg("latest deploy")
                        .event_id(event_id!("$latest")),
                ),
        )
        .await;

    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(vec![
            factory
                .text_msg("older archaeology")
                .event_id(event_id!("$older")),
        ]))
        .mount()
        .await;

    let (core, _events) = crate::Core::new(
        "search-coverage-complete",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.prime_persisted_rooms().await;

    let reached_start = session.crawl_once(&room_id).await.expect("crawl one batch");
    assert!(matches!(
        reached_start,
        CrawlOutcome::Batch(CrawlBatch {
            reached_start: true,
            ..
        })
    ));
    session.state().search.crawl.lock().settle(room_id, true);

    let coverage = session.search_coverage().await;
    assert_eq!(
        coverage.state,
        crate::protocol::SearchCoverageState::Complete
    );
    assert_eq!(coverage.rooms_failed, 0);
    assert_eq!(coverage.rooms_pending, 0);
    assert_eq!(coverage.documents, 2);

    drop(room);
}

#[async_test]
async fn test_a_spent_budget_reports_stopped_even_with_rooms_left() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let room_id = room_id!("!stopped:localhost").to_owned();
    server.mock_room_state_encryption().plain().mount().await;
    let room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous")
                .add_timeline_event(
                    EventFactory::new()
                        .room(&room_id)
                        .sender(user_id!("@kris:localhost"))
                        .text_msg("latest deploy")
                        .event_id(event_id!("$latest")),
                ),
        )
        .await;

    let (core, _events) = crate::Core::new(
        "search-coverage-stopped",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.prime_persisted_rooms().await;
    assert_eq!(
        session.search_coverage().await.state,
        crate::protocol::SearchCoverageState::Indexing
    );

    session
        .state()
        .search
        .crawl
        .lock()
        .exhaust_budget_for_test();

    let coverage = session.search_coverage().await;
    assert_eq!(
        coverage.state,
        crate::protocol::SearchCoverageState::Stopped,
        "a spent budget outranks the rooms still queued"
    );
    assert_eq!(coverage.rooms_pending, 1);

    drop(room);
}

#[async_test]
async fn test_the_crawl_serves_every_room_before_deepening_one() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;

    let busy = room_id!("!busy:localhost").to_owned();
    let quiet = room_id!("!quiet:localhost").to_owned();

    server.mock_room_state_encryption().plain().mount().await;
    let busy_room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&busy)
                .set_timeline_limited()
                .set_timeline_prev_batch("busy-previous")
                .add_timeline_event(
                    EventFactory::new()
                        .room(&busy)
                        .sender(user_id!("@kris:localhost"))
                        .text_msg("newest deploy")
                        .event_id(event_id!("$busy"))
                        .server_ts(9_000),
                ),
        )
        .await;
    let quiet_room = server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&quiet)
                .set_timeline_limited()
                .set_timeline_prev_batch("quiet-previous")
                .add_timeline_event(
                    EventFactory::new()
                        .room(&quiet)
                        .sender(user_id!("@kris:localhost"))
                        .text_msg("ancient deploy")
                        .event_id(event_id!("$quiet"))
                        .server_ts(1_000),
                ),
        )
        .await;

    let (core, _events) = crate::Core::new(
        "search-crawl-fairness",
        Box::new(crate::store::MemorySessionStore::default()),
    );
    crate::test_support::sign_in(&core, &server, client.clone()).await;
    let session = core.signed_in().unwrap();
    session.prime_persisted_rooms().await;

    assert_eq!(
        session.next_room_to_crawl().await.as_ref(),
        Some(&busy),
        "the first turn goes to the room with the newest message"
    );

    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(vec![
            EventFactory::new()
                .room(&busy)
                .sender(user_id!("@kris:localhost"))
                .text_msg("older busy archaeology")
                .event_id(event_id!("$busy_older")),
        ]))
        .mount()
        .await;
    session.crawl_once(&busy).await.expect("crawl busy");

    assert_eq!(
        session.next_room_to_crawl().await.as_ref(),
        Some(&quiet),
        "the quiet room must get a turn before the busy one is deepened again"
    );

    drop(busy_room);
    drop(quiet_room);
}

#[async_test]
async fn test_crawled_history_is_found_once_its_keys_arrive() {
    use crate::room_keys::tests::{core_for, exported, outbound_session};
    use matrix_sdk::ruma::serde::Raw;
    use serde_json::json;

    let server = MatrixMockServer::new().await;
    let (core, client, _store) = core_for(&server).await;
    let room_id = room_id!("!undecrypted:localhost").to_owned();
    server.mock_room_state_encryption().plain().mount().await;
    server
        .sync_room(
            &client,
            JoinedRoomBuilder::new(&room_id)
                .set_timeline_limited()
                .set_timeline_prev_batch("previous"),
        )
        .await;
    let (live, restored) = (outbound_session(&room_id), outbound_session(&room_id));
    let (live_key, restored_key) = (exported(&live).await, exported(&restored).await);
    let mut history = Vec::new();
    for (outbound, event_id, body) in [
        (&live, "$live", "archaeology"),
        (&restored, "$restored", "palaeontology"),
    ] {
        let content = outbound
            .0
            .encrypt(
                "m.room.message",
                &serde_json::from_value(json!({ "msgtype": "m.text", "body": body })).unwrap(),
            )
            .await
            .content;
        history.push(
            Raw::new(&json!({
                "type": "m.room.encrypted",
                "event_id": event_id,
                "room_id": room_id,
                "sender": "@sender:example.org",
                "origin_server_ts": crate::search::now_ms(),
                "content": content,
            }))
            .unwrap()
            .cast_unchecked::<ruma::events::AnyTimelineEvent>(),
        );
    }
    server
        .mock_room_messages()
        .ok(RoomMessagesResponseTemplate::default().events(history))
        .mock_once()
        .mount()
        .await;
    let import = async |key| {
        client
            .olm_machine_for_testing()
            .await
            .as_ref()
            .unwrap()
            .store()
            .import_exported_room_keys(vec![key], |_, _| {})
            .await
            .unwrap();
    };
    let directory = tempfile::tempdir().unwrap();
    let store_id = directory.path().to_str().unwrap();

    let session = core.signed_in().unwrap();
    session.open_search_index(store_id).await;
    session.crawl_once(&room_id).await.expect("crawled page");
    session.watch_search_keys();
    wait_for_hits(&core, &room_id, "archaeology", 0).await;
    import(live_key).await;
    wait_for_hits(&core, &room_id, "archaeology", 1).await;
    wait_for_hits(&core, &room_id, "palaeontology", 0).await;

    session.state().session_tasks.lock().clear();
    import(restored_key).await;
    crate::test_support::set_session(
        &core,
        Some(crate::session::Session {
            state: std::sync::Arc::default(),
            ..session.session().clone()
        }),
    );
    let reopened = core.signed_in().unwrap();
    reopened.open_search_index(store_id).await;
    reopened.watch_search_keys();
    wait_for_hits(&core, &room_id, "palaeontology", 1).await;
    let store = reopened.search_store().await;
    assert!(store.undecrypted_sessions().await.unwrap().is_empty());
    reopened.state().session_tasks.lock().clear();
}
