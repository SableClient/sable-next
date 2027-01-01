use std::collections::HashSet;
use std::sync::Arc;
use std::sync::atomic::AtomicUsize;

use ruma_common::{EventId, OwnedRoomId, OwnedUserId, RoomId, event_id, room_id};

use super::{DATABASE, Hit, Key, Location, RoomTx, Store, open_connection, open_or_start_over};
use crate::exec::{Exec, Result, block_on};
use crate::{Document, IndexFilter, SearchAttachment, SearchOrder, sql};

struct Index(Store);

impl Index {
    fn new() -> Self {
        Self(Store::memory())
    }

    fn with_room<R>(&self, work: impl AsyncFnOnce(&mut RoomTx<'_>) -> Result<R>) -> R {
        block_on(async {
            let mut tx = self.0.room(room()).await?;
            let result = work(&mut tx).await?;
            tx.commit().await?;
            Ok::<_, crate::SqlError>(result)
        })
        .expect("room work")
    }

    fn upsert(&self, document: Document) {
        self.with_room(async move |tx| tx.upsert(&document).await);
    }

    fn search(
        &self,
        query: &str,
        filter: &IndexFilter,
        order: SearchOrder,
        limit: usize,
        offset: usize,
    ) -> Vec<Hit> {
        block_on(
            self.0
                .search(query, filter, HashSet::new(), order, limit, offset),
        )
        .expect("search")
    }

    fn len(&self) -> usize {
        block_on(self.0.documents()).expect("count")
    }
}

fn document(
    seed: &str,
    body: &str,
    sender: &str,
    ts: u64,
    attachment: Option<SearchAttachment>,
    mentions: Vec<OwnedUserId>,
) -> Document {
    Document {
        attachments: attachment.into_iter().collect(),
        mentions,
        encrypted: Some(false),
        ..Document::new(
            EventId::parse(format!("${seed}")).expect("event id"),
            sender.try_into().expect("user id"),
            ts,
            body.to_owned(),
        )
    }
}

fn file_store(
    location: &Location,
    key: Option<&Key>,
) -> std::result::Result<Store, sql::OpenError> {
    let connection = open_connection(location, key)?;
    Ok(Store::from_exec(Exec::Native(Arc::new(
        parking_lot::Mutex::new(Some(connection)),
    ))))
}

fn room() -> &'static RoomId {
    room_id!("!store:localhost")
}

fn index_of(bodies: &[&str]) -> Index {
    let index = Index::new();
    for (position, body) in bodies.iter().enumerate() {
        index.upsert(document(
            &position.to_string(),
            body,
            "@kris:localhost",
            position as u64,
            None,
            Vec::new(),
        ));
    }
    index
}

fn ranked_words(index: &Index, query: &str, words: &[&str], order: SearchOrder) -> Vec<u32> {
    let filter = IndexFilter {
        words: words.iter().map(|word| (*word).to_owned()).collect(),
        ..IndexFilter::default()
    };
    index
        .search(query, &filter, order, 50, 0)
        .into_iter()
        .map(|hit| {
            hit.event_id
                .as_str()
                .trim_start_matches('$')
                .parse()
                .unwrap()
        })
        .collect()
}

fn ranked(index: &Index, query: &str) -> Vec<u32> {
    ranked_words(index, query, &[], SearchOrder::Rank)
}

fn found_unexpanded(index: &Index, query: &str) -> Vec<u32> {
    let mut found = ranked_words(index, query, &[], SearchOrder::Recent);
    found.sort_unstable();
    found
}

fn key(byte: u8) -> Key {
    Key::new([byte; 32])
}

#[test]
fn an_encrypted_database_holds_no_plaintext_and_needs_its_key() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("search.sqlite3");
    let location = Location::File(path.clone());
    {
        let store = file_store(&location, Some(&key(1))).unwrap();
        let index = Index(store);
        index.upsert(document(
            "secret",
            "a hunter2 passphrase nobody should read",
            "@kris:localhost",
            1,
            None,
            Vec::new(),
        ));
    }

    let bytes = std::fs::read(&path).unwrap();
    for needle in ["hunter2", "passphrase", "@kris:localhost", "SQLite format"] {
        assert!(
            !bytes
                .windows(needle.len())
                .any(|window| window == needle.as_bytes()),
            "{needle:?} is readable in the file"
        );
    }
    open_connection(&location, Some(&key(2))).unwrap_err();
    open_connection(&location, None).unwrap_err();

    let reopened = Index(file_store(&location, Some(&key(1))).unwrap());
    let hits = reopened.search("hunter2", &IndexFilter::default(), SearchOrder::Rank, 5, 0);
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].event_id.as_str(), "$secret");
}

#[test]
fn a_database_of_an_older_schema_is_started_over() {
    let directory = tempfile::tempdir().unwrap();
    {
        let older = rusqlite::Connection::open(directory.path().join(DATABASE)).unwrap();
        older
            .execute_batch("CREATE TABLE doc (id INTEGER PRIMARY KEY); PRAGMA user_version = 1;")
            .unwrap();
    }

    let connection = open_or_start_over(directory.path(), None).unwrap();

    let indexed: i64 = connection
        .query_row("SELECT count(*) FROM fts", [], |row| row.get(0))
        .unwrap();
    assert_eq!(indexed, 0);
}

#[test]
fn a_filter_only_the_document_answers_pages_through_every_match_once() {
    let index = Index::new();
    for position in 0..700 {
        index.upsert(document(
            &position.to_string(),
            "deploy notes",
            "@kris:localhost",
            position,
            (position % 2 == 0).then_some(SearchAttachment::Image),
            Vec::new(),
        ));
    }
    let pictures = IndexFilter {
        has: vec![SearchAttachment::Image],
        ..IndexFilter::default()
    };

    let mut found = Vec::new();
    loop {
        let page = index.search("deploy", &pictures, SearchOrder::Oldest, 100, found.len());
        if page.is_empty() {
            break;
        }
        found.extend(page.into_iter().map(|hit| hit.origin_server_ts));
    }

    assert_eq!(found, (0..700).step_by(2).collect::<Vec<u64>>());
}

#[test]
fn words_of_scripts_that_stack_marks_are_told_apart_and_an_emoji_is_found() {
    let index = index_of(&["ດີ ຫຼາຍ", "ດາ ຫຼາຍ", "party 🎉 time"]);

    assert_eq!(found_unexpanded(&index, "ດີ"), [0]);
    assert_eq!(found_unexpanded(&index, "🎉"), [2]);
}

#[test]
fn a_reopened_database_keeps_its_documents_and_their_search_terms() {
    let directory = tempfile::tempdir().unwrap();
    let location = Location::File(directory.path().join("search.sqlite3"));
    {
        let index = Index(file_store(&location, None).unwrap());
        index.upsert(document(
            "1",
            "the deployment pipeline",
            "@kris:localhost",
            1,
            None,
            Vec::new(),
        ));
    }

    let reopened = Index(file_store(&location, None).unwrap());

    assert_eq!(ranked(&reopened, "pipeline"), [1]);
}

#[test]
fn thai_text_is_found_by_its_words_inside_a_run() {
    let index = index_of(&["สวัสดีครับทุกคน", "ขอบคุณมาก", "hello world"]);

    assert_eq!(
        ranked_words(&index, "สวัสดี", &["สวัสดี"], SearchOrder::Rank),
        [0]
    );
    assert_eq!(
        ranked_words(&index, "ขอบคุณ", &["ขอบคุณ"], SearchOrder::Recent),
        [1]
    );
    assert_eq!(ranked(&index, "hello"), [2]);
}

#[test]
fn a_misspelled_message_matches_the_correct_word() {
    let index = index_of(&["please deligate this", "nothing here"]);
    assert_eq!(ranked(&index, "delegate"), [0]);
}

#[test]
fn a_misspelled_query_matches_the_correct_word() {
    let index = index_of(&["please delegate this"]);
    assert_eq!(ranked(&index, "deligate"), [0]);
}

#[test]
fn an_exact_match_outranks_a_typo() {
    let index = index_of(&["the deligate came", "the delegate came"]);
    assert_eq!(ranked(&index, "delegate"), [1, 0]);
}

#[test]
fn a_swapped_pair_of_letters_is_one_typo() {
    let index = index_of(&["recieve the file"]);
    assert_eq!(ranked(&index, "receive"), [0]);
}

#[test]
fn short_words_must_match_exactly() {
    let index = index_of(&["the cat sat"]);
    assert_eq!(ranked(&index, "cot"), Vec::<u32>::new());
}

#[test]
fn the_first_letter_must_match() {
    let index = index_of(&["a great delegate"]);
    assert_eq!(ranked(&index, "selegate"), Vec::<u32>::new());
}

#[test]
fn words_with_digits_must_match_exactly() {
    let index = index_of(&["release 20240 ticket1420"]);
    assert_eq!(ranked(&index, "20250"), Vec::<u32>::new());
    assert_eq!(ranked(&index, "ticket1402"), Vec::<u32>::new());
}

#[test]
fn a_prefix_matches_longer_words() {
    let index = index_of(&["deployment pipeline"]);
    assert_eq!(ranked(&index, "dep"), [0]);
}

#[test]
fn a_date_order_finds_only_the_word_and_its_inflections() {
    let index = index_of(&["please mute it", "so I muted it", "a tokio mutex"]);
    assert_eq!(found_unexpanded(&index, "mute"), [0, 1]);
    assert_eq!(ranked(&index, "mute").len(), 3);
}

#[test]
fn a_japanese_word_is_found_inside_a_longer_word() {
    let index = index_of(&["東京都庁に行く", "京都に行く"]);
    assert_eq!(
        ranked_words(&index, "東京", &["東京"], SearchOrder::Rank),
        [0]
    );
}

#[test]
fn a_japanese_particle_does_not_weld_the_words_around_it() {
    let index = index_of(&["日本語の検索機能", "英語を勉強する"]);
    assert_eq!(
        ranked_words(
            &index,
            "日本語で検索",
            &["日本語", "で", "検索"],
            SearchOrder::Rank
        ),
        [0]
    );

    let index = index_of(&["検索を使った", "索引です"]);
    assert_eq!(
        ranked_words(
            &index,
            "検索を使う",
            &["検索", "を", "使う"],
            SearchOrder::Rank
        ),
        [0]
    );
}

#[test]
fn a_japanese_word_needs_its_pairs_in_order_and_next_to_each_other() {
    let index = index_of(&["東京都に住む", "京都から東京へ行く"]);
    assert_eq!(
        ranked_words(&index, "東京都", &["東京", "都"], SearchOrder::Rank),
        [0]
    );

    let index = index_of(&["電話番号を教える", "電話と話番号"]);
    assert_eq!(
        ranked_words(&index, "電話番号", &["電話番号"], SearchOrder::Rank),
        [0]
    );
}

#[test]
fn an_unvoiced_kana_does_not_match_its_voiced_form() {
    let index = index_of(&["か", "が"]);
    assert_eq!(ranked_words(&index, "か", &["か"], SearchOrder::Rank), [0]);
    assert_eq!(ranked_words(&index, "が", &["が"], SearchOrder::Rank), [1]);
}

#[test]
fn a_query_split_into_words_finds_a_message_across_a_word_boundary() {
    let index = index_of(&["日本語を勉強する", "日本語の本", "英語"]);
    assert_eq!(
        ranked_words(&index, "日本語勉強", &["日本語", "勉強"], SearchOrder::Rank),
        [0, 1]
    );
}

#[test]
fn a_query_without_words_needs_its_whole_run() {
    let index = index_of(&["日本語を勉強する", "日本語勉強会"]);
    assert_eq!(ranked(&index, "日本語勉強"), [1]);
}

#[test]
fn a_removed_document_stops_matching() {
    let index = index_of(&["delegate", "delegate"]);
    index.with_room(async |tx| {
        tx.remove(event_id!("$0"));
        Ok(())
    });

    assert_eq!(ranked(&index, "delegate"), [1]);
    assert_eq!(index.len(), 1);
}

#[test]
fn a_changed_body_replaces_the_terms_it_was_found_by() {
    let index = index_of(&["first draft"]);
    index.upsert(document(
        "0",
        "final version",
        "@kris:localhost",
        0,
        None,
        Vec::new(),
    ));

    assert_eq!(ranked(&index, "draft"), Vec::<u32>::new());
    assert_eq!(ranked(&index, "version"), [0]);
    assert_eq!(index.len(), 1);
}

#[test]
fn the_oldest_documents_go_first_when_the_database_outgrows_its_budget() {
    let index = Index::new();
    for position in 0..400_u64 {
        index.upsert(document(
            &format!("d{position}"),
            &format!("deploy note number {position} with some padding text to fill pages"),
            "@kris:localhost",
            1_000 + position,
            None,
            Vec::new(),
        ));
    }
    let full = block_on(index.0.used_bytes()).unwrap();

    let evicted = block_on(index.0.evict_to(full / 2)).unwrap();

    assert_eq!(evicted, [room().to_owned()]);
    let left = index.len();
    assert!(left > 0 && left < 400, "{left} documents are left");
    assert!(block_on(index.0.used_bytes()).unwrap() <= full / 2);
    let newest = index.search("note", &IndexFilter::default(), SearchOrder::Oldest, 1, 0);
    assert_eq!(newest.len(), 1);
    assert!(newest[0].origin_server_ts > 1_000, "the oldest are gone");
    let floor = block_on(index.0.floor(room())).unwrap();
    assert_eq!(floor, newest[0].origin_server_ts.min(floor));
    assert!(floor > 1_000);
    assert!(
        index
            .search("399", &IndexFilter::default(), SearchOrder::Rank, 5, 0)
            .iter()
            .any(|hit| hit.event_id.as_str() == "$d399"),
        "the newest survive"
    );
}

#[test]
fn a_forgotten_room_leaves_nothing_behind() {
    let index = index_of(&["delegate this", "and that"]);
    index.with_room(async |tx| {
        tx.mark_classified(event_id!("$0"), 0);
        Ok(())
    });

    block_on(index.0.forget_room(room())).unwrap();

    assert_eq!(index.len(), 0);
    assert_eq!(ranked(&index, "delegate"), Vec::<u32>::new());
    assert_eq!(
        block_on(index.0.rooms()).unwrap(),
        Vec::<OwnedRoomId>::new()
    );
    assert!(!block_on(index.0.is_classified(room(), "$0")).unwrap());
}

fn counted_wire_index() -> (Index, Arc<AtomicUsize>) {
    let connection = open_connection(&Location::Memory, None).unwrap();
    let batches = Arc::new(AtomicUsize::new(0));
    let index = Index(Store::from_exec(Exec::Wire(
        Arc::new(parking_lot::Mutex::new(connection)),
        batches.clone(),
    )));
    (index, batches)
}

#[test]
fn events_read_ahead_are_written_in_one_batch() {
    let (index, batches) = counted_wire_index();
    let documents: Vec<_> = (0..50_u64)
        .map(|position| {
            let seed = position.to_string();
            document(
                &seed,
                "hello",
                "@kris:localhost",
                position,
                None,
                Vec::new(),
            )
        })
        .collect();
    let event_ids: Vec<_> = documents
        .iter()
        .map(|document| document.event_id.clone())
        .collect();

    let used = index.with_room(async move |tx| {
        tx.read_ahead(&event_ids).await?;
        let before = batches.load(std::sync::atomic::Ordering::Relaxed);
        for document in documents {
            let document = tx.apply_pending(document, |_, _, _| Vec::new()).await?;
            tx.upsert(&document).await?;
        }
        tx.commit().await?;
        Ok(batches.load(std::sync::atomic::Ordering::Relaxed) - before)
    });

    assert_eq!(used, 1);
    assert_eq!(index.len(), 50);
}

#[test]
fn an_event_written_after_it_was_read_ahead_is_read_again() {
    let index = Index::new();
    let first = document("a", "first", "@kris:localhost", 1, None, Vec::new());
    let second = Document {
        body: "second".to_owned(),
        ..first.clone()
    };
    let event_id = first.event_id.clone();

    index.with_room(async move |tx| {
        tx.read_ahead(std::slice::from_ref(&event_id)).await?;
        assert!(tx.document(&event_id).await?.is_none());
        tx.upsert(&first).await?;
        assert_eq!(tx.document(&event_id).await?.unwrap().body, "first");
        tx.upsert(&second).await?;
        assert_eq!(tx.document(&event_id).await?.unwrap().body, "second");
        tx.remove(&event_id);
        assert!(tx.document(&event_id).await?.is_none());
        Ok(())
    });

    assert_eq!(index.len(), 0);
}

#[test]
fn an_edit_queued_after_its_message_was_read_ahead_still_applies() {
    let index = Index::new();
    let message = document("a", "first", "@kris:localhost", 1, None, Vec::new());
    let event_id = message.event_id.clone();

    let applied = index.with_room(async move |tx| {
        tx.read_ahead(std::slice::from_ref(&event_id)).await?;
        tx.queue_edit(&event_id, event_id!("$edit"), &"edited")?;
        tx.apply_pending(message, |document, edits, _| {
            document.body = format!("{} edit", edits.len());
            Vec::new()
        })
        .await
    });

    assert_eq!(applied.body, "1 edit");
}

fn wire_index() -> Index {
    counted_wire_index().0
}

fn fill(index: &Index, bodies: &[&str]) {
    for (position, body) in bodies.iter().enumerate() {
        index.upsert(document(
            &position.to_string(),
            body,
            "@kris:localhost",
            position as u64,
            None,
            Vec::new(),
        ));
    }
}

#[test]
fn over_the_wire_search_ranks_exact_words_above_typos_and_finds_thai() {
    let index = wire_index();
    fill(
        &index,
        &["the deligate came", "the delegate came", "สวัสดีครับทุกคน"],
    );

    assert_eq!(ranked(&index, "delegate"), [1, 0]);
    assert_eq!(
        ranked_words(&index, "สวัสดี", &["สวัสดี"], SearchOrder::Rank),
        [2]
    );
}

#[test]
fn over_the_wire_the_oldest_documents_are_evicted_and_a_removed_one_is_gone() {
    let index = wire_index();
    for position in 0..300_u64 {
        index.upsert(document(
            &format!("d{position}"),
            &format!("deploy note number {position} with some padding text to fill pages"),
            "@kris:localhost",
            1_000 + position,
            None,
            Vec::new(),
        ));
    }
    let full = block_on(index.0.used_bytes()).unwrap();
    block_on(index.0.evict_to(full / 2)).unwrap();
    assert!(index.len() < 300);

    index.with_room(async |tx| {
        tx.remove(event_id!("$d299"));
        Ok(())
    });
    assert!(
        index
            .search("299", &IndexFilter::default(), SearchOrder::Rank, 5, 0)
            .is_empty()
    );
}

#[test]
fn a_message_repeated_in_a_copied_part_keeps_its_last_copy() {
    let index = wire_index();
    let copy = |body: &str| document("1", body, "@kris:localhost", 1, None, Vec::new());

    index.with_room(async |tx| {
        tx.import(
            vec![copy("first copy"), copy("second copy")],
            Vec::new(),
            Vec::new(),
            |_, _, _| Vec::new(),
        )
        .await
    });

    assert_eq!(block_on(index.0.documents()).unwrap(), 1);
    assert_eq!(ranked(&index, "second"), [1]);
    assert_eq!(ranked(&index, "first"), Vec::<u32>::new());
}
