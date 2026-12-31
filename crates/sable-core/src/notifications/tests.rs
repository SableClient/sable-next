use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use matrix_sdk::Client;
use matrix_sdk::deserialized_responses::TimelineEvent;
use matrix_sdk::store::RoomLoadSettings;
use matrix_sdk::test_utils::client::{
    mock_prev_session_tokens_with_refresh, mock_session_meta, oauth,
};
use matrix_sdk::test_utils::mocks::{MatrixMockServer, RoomContextResponseTemplate};
use matrix_sdk_base::crypto::olm::{
    Account, EncryptionSettings, InboundGroupSession, OutboundGroupSession, SenderData,
};
use matrix_sdk_base::crypto::store::types::BackupDecryptionKey;
use matrix_sdk_base::crypto::types::EventEncryptionAlgorithm;
use matrix_sdk_test::JoinedRoomBuilder;
use matrix_sdk_test::event_factory::{EventBuilder, EventFactory};
use rstest::rstest;
use ruma::api::client::receipt::create_receipt::v3::ReceiptType;
use ruma::events::receipt::ReceiptThread;
use ruma::events::{AnyGlobalAccountDataEvent, AnyRoomAccountDataEvent, AnySyncTimelineEvent};
use ruma::push::{
    Action, ConditionalPushRule, EventMatchConditionData, NewConditionalPushRule, NewPushRule,
    NewSimplePushRule, PredefinedUnderrideRuleId, PushCondition, RuleKind, Ruleset, Tweak,
};
use ruma::serde::Raw;
use ruma::{
    EventId, MilliSecondsSinceUnixEpoch, RoomId, UserId, event_id, mxc_uri, owned_device_id,
    room_id, user_id,
};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::sync::Notify;
use tokio::time::{Instant, timeout};
use wiremock::matchers::{
    body_json, body_partial_json, header, method, path, path_regex, query_param,
    query_param_is_missing,
};
use wiremock::{Mock, MockGuard, Request, Respond, ResponseTemplate, Times};

use super::cold::{PushHost, push_account, push_host};
use super::push_cache::cold_host;
use super::{
    ColdPush, PushClient, PushSession, cold_push_store_dir, decrypt_cold_push,
    fetch_cold_push_event, restore_push_client,
};
use crate::Core;
use crate::credentials::LoginTokens;
use crate::preview::describe;
use crate::protocol::{CoreEvent, PushFetchView};
use crate::push_sync::STOP_WAIT;
use crate::sealed_account_data::{AccountDataKey, cache_key};
use crate::session::{
    AccountRegistry, AccountState, Credentials, PersistedAccount, PersistedSession, base_client,
    restore_client, restore_credentials, store_lease,
};
use crate::store::{ExclusiveFileSessionStore, FileSessionStore, SessionStore};
use crate::test_support::{get, get_match, message, post, post_match, put_match, raw};

fn event(value: &Value) -> AnySyncTimelineEvent {
    Raw::<AnySyncTimelineEvent>::from_json_string(value.to_string())
        .expect("the fixture is valid JSON")
        .deserialize()
        .expect("the fixture is a timeline event")
}

#[test]
fn a_cold_push_only_opens_its_exact_authenticated_account() {
    let account = |account_id: &str, store_id: &str, device_id: &str, needs_reauth: bool| {
        json!({
            "account_id": account_id, "store_id": store_id, "needs_reauth": needs_reauth,
            "session": {"homeserver": "https://example.org", "credentials": {
                "kind": "password", "user_id": ALICE, "device_id": device_id, "access_token": "token"
            }}
        })
    };
    let accounts: AccountRegistry = serde_json::from_value(json!({
        "version": 1, "active_account_id": "a1", "next_account_id": 3,
        "accounts": [account("a1", "one", "A", false), account("a2", "two", "B", true)]
    }))
    .expect("the account registry fixture is valid");

    assert_eq!(
        push_account(&accounts, ALICE, "A").map(|account| &account.store_id),
        Some(&"one".to_owned())
    );
    assert!(push_account(&accounts, ALICE, "B").is_none());
    assert!(push_account(&accounts, "@mallory:example.org", "A").is_none());
}

#[test]
fn a_cold_push_uses_androids_files_directory() {
    assert_eq!(
        cold_push_store_dir(Path::new("/data/user/0/moe.sable.client")),
        Path::new("/data/user/0/moe.sable.client/files")
    );
}

/// A server whose versions are known, and no more.
async fn versioned_server() -> MatrixMockServer {
    let server = MatrixMockServer::new().await;
    server.mock_versions().ok().mount().await;
    server
}

fn password_session(server: &MatrixMockServer) -> PersistedSession {
    serde_json::from_value(json!({
        "homeserver": server.uri(), "resolved_homeserver": server.uri(),
        "credentials": {"kind": "password", "user_id": ALICE,
            "device_id": "A", "access_token": "test-token"}
    }))
    .unwrap()
}

async fn restored(store_id: &str, session: &PersistedSession) -> Client {
    let client = restore_client(store_id, session, true).await.unwrap();
    restore_credentials(&client, session).await.unwrap();
    client
}

const COLD_ROOM: &str = "!cold:example.org";
const ALICE: &str = "@alice:example.org";
const SENDER: &str = "@sender:example.org";

struct ColdFixture {
    data_dir: TempDir,
    client: Option<Client>,
    outbound: OutboundGroupSession,
    server: MatrixMockServer,
}

impl ColdFixture {
    async fn new(joined: JoinedRoomBuilder, rules: Option<Ruleset>) -> Self {
        let data_dir = tempfile::tempdir().unwrap();
        let store_dir = cold_push_store_dir(data_dir.path());
        let server = versioned_server().await;
        let persisted = password_session(&server);
        FileSessionStore::new(&store_dir)
            .save(serde_json::to_vec(&persisted).unwrap())
            .await
            .unwrap();
        let client = restored(store_dir.to_str().unwrap(), &persisted).await;
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                if let Some(rules) = rules {
                    builder.add_global_account_data(EventFactory::new().push_rules(rules));
                }
                builder.add_joined_room(joined);
            })
            .await;
        let outbound = shared_room_key(&client).await;
        Self {
            data_dir,
            client: Some(client),
            outbound,
            server,
        }
    }

    async fn sync_account_data(&self, event: impl Into<Raw<AnyGlobalAccountDataEvent>>) {
        self.server
            .mock_sync()
            .ok_and_run(self.client.as_ref().unwrap(), |builder| {
                builder.add_global_account_data(event);
            })
            .await;
    }

    async fn push(&self, event_type: &str, content: Value) -> String {
        encrypted_push(&self.outbound, event_type, content).await
    }

    async fn push_text(&self, body: &str) -> String {
        self.push("m.room.message", text(body)).await
    }

    async fn decrypt(&self, device: &str, event: &str) -> ColdPush {
        decrypt_cold_push(self.data_dir.path(), ALICE, device, COLD_ROOM, event, true).await
    }

    async fn decrypt_locally(&self, event: &str) -> ColdPush {
        decrypt_cold_push(self.data_dir.path(), ALICE, "A", COLD_ROOM, event, false).await
    }

    async fn fetch_served(&self, device: &str, event_id: &str) -> PushFetchView {
        fetch_cold_push_event(self.data_dir.path(), ALICE, device, COLD_ROOM, event_id).await
    }

    async fn open_session(&self) -> PushSession {
        let store_dir = cold_push_store_dir(self.data_dir.path());
        PushSession::open(&store_dir, ALICE, "A", COLD_ROOM)
            .await
            .unwrap()
    }
}

fn text(body: &str) -> Value {
    json!({"msgtype": "m.text", "body": body})
}

fn cold_factory() -> EventFactory {
    EventFactory::new()
        .room(room_id!("!cold:example.org"))
        .sender(user_id!("@sender:example.org"))
}

#[tokio::test]
async fn a_cold_push_decrypts_from_androids_persisted_store() {
    let mut fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let event = fixture.push_text("Cold preview 🔐").await;
    // A second SDK client must coexist with the warm application's store owner.
    let ColdPush::Clear(clear) = fixture.decrypt("A", &event).await else {
        panic!("cold decryption while the application has the store open");
    };
    assert_eq!(
        serde_json::from_str::<Value>(&clear).unwrap()["content"]["body"],
        "Cold preview 🔐"
    );
    drop(fixture.client.take());
    assert!(matches!(
        fixture.decrypt("A", &event).await,
        ColdPush::Clear(_)
    ));
    assert_eq!(
        fixture.decrypt("OTHER", &event).await,
        ColdPush::Undecryptable
    );
    assert!(!fixture.data_dir.path().join("session.json").exists());
}

async fn shared_room_key(client: &Client) -> OutboundGroupSession {
    let room = room_id!("!cold:example.org");
    let sender = Account::new(user_id!("@sender:example.org"));
    let keys = sender.identity_keys();
    let outbound = OutboundGroupSession::new(
        owned_device_id!("SENDER"),
        Arc::new(keys),
        room,
        EncryptionSettings::default(),
    )
    .unwrap();
    let inbound = InboundGroupSession::new(
        outbound.sender_key(),
        keys.ed25519,
        room,
        &outbound.session_key().await,
        SenderData::unknown(),
        None,
        EventEncryptionAlgorithm::MegolmV1AesSha2,
        None,
        false,
    )
    .unwrap();
    client
        .olm_machine_for_testing()
        .await
        .as_ref()
        .unwrap()
        .store()
        .import_room_keys(vec![inbound.export().await], None, |_, _| ())
        .await
        .unwrap();
    outbound
}

/// An account signed in on this device, before any core or push opened its store.
struct SavedLogin {
    data_dir: TempDir,
    store_dir: PathBuf,
    account: PersistedAccount,
    server: MatrixMockServer,
}

impl SavedLogin {
    async fn new() -> Self {
        let server = versioned_server().await;
        let session = password_session(&server);
        Self::with_session(server, session).await
    }

    async fn with_session(server: MatrixMockServer, session: PersistedSession) -> Self {
        let data_dir = tempfile::tempdir().unwrap();
        let store_dir = cold_push_store_dir(data_dir.path());
        let mut registry = AccountRegistry::empty();
        let (account_id, store_id) = registry.allocate_account(store_dir.to_str().unwrap());
        registry.upsert(PersistedAccount {
            account_id,
            store_id,
            session,
            state: AccountState::Usable,
        });
        FileSessionStore::new(&store_dir)
            .save(serde_json::to_vec(&registry).unwrap())
            .await
            .unwrap();
        let account = registry.accounts.remove(0);
        restored(&account.store_id, &account.session).await;
        Self {
            data_dir,
            store_dir,
            account,
            server,
        }
    }

    fn core(&self) -> Arc<Core> {
        let store = Box::new(FileSessionStore::new(&self.store_dir));
        Core::new(self.store_dir.to_str().unwrap(), store).0
    }

    /// The core of a process that keeps every other one off the login.
    fn exclusive_core(&self) -> Arc<Core> {
        let store = Box::new(ExclusiveFileSessionStore::new(&self.store_dir));
        Core::new(self.store_dir.to_str().unwrap(), store).0
    }

    async fn push_host(&self) -> Option<PushHost> {
        push_host(&self.store_dir, ALICE, "A", RoomLoadSettings::default()).await
    }

    async fn push_client(&self) -> PushClient {
        restore_push_client(&self.store_dir, ALICE, "A")
            .await
            .unwrap()
    }

    /// Only a cached client can still serve a push afterwards.
    async fn forget(&self) {
        tokio::fs::remove_file(self.store_dir.join("session.json"))
            .await
            .unwrap();
    }

    async fn push_sync(&self, event_id: Option<&str>, deadline: Instant) -> bool {
        push_sync(&self.store_dir, ALICE, "A", event_id, deadline).await
    }

    fn spawn_push_sync(&self) -> tokio::task::JoinHandle<bool> {
        let store_dir = self.store_dir.clone();
        tokio::spawn(async move {
            push_sync(&store_dir, ALICE, "A", Some(SYNCED), deadline_in(20)).await
        })
    }
}

async fn open_first_account(core: &Arc<Core>) {
    let accounts = core.accounts().await.unwrap();
    core.open_saved_account(&accounts.accounts[0])
        .await
        .unwrap();
}

#[tokio::test]
async fn a_push_decrypts_on_the_client_the_core_opens_for_its_login() {
    let login = SavedLogin::new().await;
    let store_id = &login.account.store_id;
    let core = login.core();
    core.accounts().await.unwrap();
    let client = core.open_saved_account(&login.account).await.unwrap();
    login
        .server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_joined_room(cold_room_with_members());
        })
        .await;
    let outbound = shared_room_key(&client).await;
    let event = encrypted_push(&outbound, "m.room.message", text("Shared preview")).await;
    let held = base_client(store_id).unwrap();

    let data_dir = login.data_dir.path();
    let decrypted = decrypt_cold_push(data_dir, ALICE, "A", COLD_ROOM, &event, true).await;

    assert!(matches!(decrypted, ColdPush::Clear(_)));
    let owner = base_client(store_id).expect("the core's client still owns the store");
    assert!(Arc::ptr_eq(&held, &owner));
}

#[tokio::test]
async fn pusher_upkeep_uses_the_client_of_the_core_in_the_process() {
    let login = SavedLogin::new().await;
    let core = login.core();

    let upkeep = login.push_client().await;

    assert!(core.clients.contains(&login.account.account_id));
    assert!(base_client(&login.account.store_id).is_some());
    drop(upkeep);
}

#[tokio::test]
async fn a_core_opens_a_store_only_once_the_push_that_opened_it_is_done() {
    let login = SavedLogin::new().await;
    let cold = login.push_client().await;
    let core = login.exclusive_core();
    let open = open_first_account(&core);
    tokio::pin!(open);

    assert!(
        timeout(Duration::from_millis(200), &mut open)
            .await
            .is_err(),
        "two clients on one crypto store overwrite each other's Olm sessions"
    );
    drop(cold);
    timeout(Duration::from_secs(5), open)
        .await
        .expect("the core opens once the push is done");
}

#[tokio::test]
async fn a_core_drops_an_idle_cached_push_client_before_opening_its_store() {
    let login = SavedLogin::new().await;
    let cached = cold_host(&login.store_dir, ALICE, "A").await.unwrap();
    assert!(matches!(*cached, PushHost::Own(_)));
    drop(cached);

    let core = login.exclusive_core();
    timeout(Duration::from_secs(5), open_first_account(&core))
        .await
        .expect("the core evicts the idle push client instead of waiting on it");
}

#[tokio::test]
async fn a_push_on_the_cores_client_leaves_its_store_free_for_the_core() {
    let login = SavedLogin::new().await;
    let core = login.core();
    let host = login.push_host().await;
    let Some(PushHost::Shared { client, .. }) = &host else {
        panic!("the push borrows the core's client");
    };

    timeout(Duration::from_secs(1), store_lease(&login.account.store_id))
        .await
        .expect("the push shares the core's client instead of reserving its store");
    let session_client = core.open_saved_account(&login.account).await.unwrap();
    assert_eq!(session_client.device_id(), client.device_id());
    assert!(core.clients.contains(&login.account.account_id));
}

#[tokio::test]
async fn a_push_for_an_inactive_account_leaves_no_client_or_open_store_behind() {
    let login = SavedLogin::new().await;
    let store_id = &login.account.store_id;
    let core = login.core();
    let host = login.push_host().await;
    assert!(matches!(host, Some(PushHost::Shared { .. })));
    assert!(core.clients.contains(&login.account.account_id));

    drop(host);

    timeout(Duration::from_secs(5), async {
        while !core.clients.is_empty() || base_client(store_id).is_some() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("the push's client is evicted and its stores are released");
    drop(store_lease(store_id).await);
}

#[tokio::test]
async fn a_push_for_a_login_whose_key_is_gone_asks_to_sign_in_again_quietly() {
    let login = SavedLogin::new().await;
    let (core, mut events) = Core::new(
        login.store_dir.to_str().unwrap(),
        Box::new(FileSessionStore::new(&login.store_dir)),
    );
    core.accounts().await.unwrap();
    std::fs::write(login.store_dir.join("login-tokens/key"), "another-device").unwrap();

    for _ in 0..2 {
        assert!(login.push_host().await.is_none());
    }

    assert!(!core.accounts().await.unwrap().accounts[0].state.usable());
    while let Ok(event) = events.try_recv() {
        assert!(!matches!(event, CoreEvent::Failure { .. }), "{event:?}");
    }
}

#[tokio::test]
async fn pushes_reuse_one_restored_client() {
    let login = SavedLogin::new().await;

    let first = cold_host(&login.store_dir, ALICE, "A").await;
    assert!(matches!(first.as_deref(), Some(PushHost::Own(_))));
    drop(first);
    login.forget().await;
    assert!(cold_host(&login.store_dir, ALICE, "A").await.is_some());
}

#[tokio::test]
async fn the_cache_gives_way_to_a_starting_core() {
    let login = SavedLogin::new().await;
    drop(cold_host(&login.store_dir, ALICE, "A").await);

    let core = login.core();
    let host = cold_host(&login.store_dir, ALICE, "A").await;
    assert!(matches!(host.as_deref(), Some(PushHost::Shared { .. })));
    drop(host);
    drop(core);

    login.forget().await;
    assert!(cold_host(&login.store_dir, ALICE, "A").await.is_none());
}

#[tokio::test]
async fn an_evicted_login_is_restored_from_what_is_saved() {
    let login = SavedLogin::new().await;
    drop(cold_host(&login.store_dir, ALICE, "A").await);

    super::evict_push_cache(&login.store_dir);

    login.forget().await;
    assert!(cold_host(&login.store_dir, ALICE, "A").await.is_none());
}

async fn encrypted_push(
    outbound: &OutboundGroupSession,
    event_type: &str,
    content: Value,
) -> String {
    let content = outbound
        .encrypt(event_type, &serde_json::from_value(content).unwrap())
        .await
        .content;
    json!({"type": "m.room.encrypted", "event_id": "$cold", "sender": SENDER,
        "origin_server_ts": 1, "content": content})
    .to_string()
}

fn cold_room_with_members() -> JoinedRoomBuilder {
    cold_room_without_me().add_state_event(cold_factory().member(user_id!("@alice:example.org")))
}

fn cold_room_without_me() -> JoinedRoomBuilder {
    let factory = cold_factory();
    JoinedRoomBuilder::new(room_id!("!cold:example.org"))
        .add_state_event(factory.member(user_id!("@sender:example.org")))
        .add_state_event(factory.power_levels())
}

#[tokio::test]
async fn a_cold_push_from_an_ignored_sender_is_discarded() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let ignored = [user_id!("@sender:example.org").to_owned()];
    fixture
        .sync_account_data(EventFactory::new().ignored_user_list(ignored))
        .await;
    let message = fixture.push_text("hello").await;

    assert_eq!(fixture.decrypt("A", &message).await, ColdPush::Discard);
}

fn default_rules() -> Ruleset {
    Ruleset::server_default(user_id!("@alice:example.org"))
}

/// The default rules, with messages kept silent.
fn mentions_only_rules() -> Ruleset {
    let mut rules = default_rules();
    let message = PredefinedUnderrideRuleId::Message;
    rules
        .set_actions(RuleKind::Underride, message.as_str(), vec![])
        .unwrap();
    rules
}

fn with_room_rule(mut rules: Ruleset, actions: Vec<Action>) -> Ruleset {
    let room_id = room_id!("!cold:example.org").to_owned();
    let rule = NewPushRule::Room(NewSimplePushRule::new(room_id, actions));
    rules.insert(rule, None, None).unwrap();
    rules
}

fn reaction_to(target: &str) -> Value {
    json!({"m.relates_to": {"rel_type": "m.annotation", "event_id": target, "key": "👍"}})
}

#[tokio::test]
async fn a_cold_push_the_push_rules_silence_is_discarded() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let reaction = fixture.push("m.reaction", reaction_to("$target")).await;
    let message = fixture.push_text("hello").await;

    assert_eq!(fixture.decrypt("A", &reaction).await, ColdPush::Discard);
    assert_eq!(
        session(&fixture).await.decrypt(&reaction).await,
        ColdPush::Discard
    );
    assert!(matches!(
        fixture.decrypt("A", &message).await,
        ColdPush::Clear(_)
    ));

    let rules = mentions_only_rules();
    let fixture = ColdFixture::new(cold_room_with_members(), Some(rules)).await;
    let message = fixture.push_text("hello").await;

    assert_eq!(fixture.decrypt("A", &message).await, ColdPush::Discard);
    assert_eq!(
        session(&fixture).await.decrypt(&message).await,
        ColdPush::Discard
    );
}

#[tokio::test]
async fn a_cold_push_notifies_only_for_reactions_to_our_own_events() {
    let is_reaction = PushCondition::EventMatch(EventMatchConditionData::new(
        "type".to_owned(),
        "m.reaction".to_owned(),
    ));
    let to_me = serde_json::from_value(json!({
        "kind": "im.nheko.msc3664.related_event_match",
        "rel_type": "m.annotation", "key": "sender", "pattern": ALICE
    }))
    .unwrap();
    let rule = NewConditionalPushRule::new(
        "moe.sable.reaction_to_me".to_owned(),
        vec![is_reaction, to_me],
        vec![Action::Notify],
    );
    let mut rules = default_rules();
    rules
        .insert(NewPushRule::Override(rule), None, None)
        .unwrap();
    let fixture = ColdFixture::new(cold_room_with_members(), Some(rules)).await;
    for (id, sender) in [
        (event_id!("$mine"), user_id!("@alice:example.org")),
        (event_id!("$theirs"), user_id!("@sender:example.org")),
    ] {
        let event = cold_factory().text_msg("hi").sender(sender).event_id(id);
        fixture
            .server
            .mock_room_event()
            .expect_access_token("test-token")
            .match_event_id()
            .ok(event.into_event())
            .mount()
            .await;
    }
    let to_mine = fixture.push("m.reaction", reaction_to("$mine")).await;
    let to_theirs = fixture.push("m.reaction", reaction_to("$theirs")).await;

    assert!(matches!(
        fixture.decrypt("A", &to_mine).await,
        ColdPush::Clear(_)
    ));
    assert_eq!(fixture.decrypt("A", &to_theirs).await, ColdPush::Discard);
}

#[tokio::test]
async fn a_cold_push_without_our_membership_follows_the_push_rules() {
    let rules = with_room_rule(default_rules(), vec![]);
    let fixture = ColdFixture::new(cold_room_without_me(), Some(rules)).await;
    let sticker = json!({"body": "wave", "url": "mxc://example.org/wave", "info": {}});
    let sticker = fixture.push("m.sticker", sticker).await;

    assert!(matches!(
        fixture.decrypt("A", &sticker).await,
        ColdPush::Clear(_)
    ));

    let fixture = ColdFixture::new(cold_room_without_me(), None).await;
    let members = [ALICE, SENDER].map(|id| cold_factory().member(<&UserId>::try_from(id).unwrap()));
    fixture
        .server
        .mock_get_members()
        .ok(members.map(EventBuilder::into_raw).into())
        .mount()
        .await;
    let message = fixture.push_text("hello").await;

    assert!(matches!(
        fixture.decrypt("A", &message).await,
        ColdPush::Clear(_)
    ));
}

fn pushes_every_encrypted_event() -> Ruleset {
    let mut rules = default_rules();
    let rule: ConditionalPushRule = serde_json::from_value(json!({
        "rule_id": ".org.matrix.msc4028.encrypted_event",
        "default": true,
        "enabled": true,
        "conditions": [{"kind": "event_match", "key": "type", "pattern": "m.room.encrypted"}],
        "actions": ["notify"],
    }))
    .unwrap();
    rules.override_.insert(rule);
    rules
}

#[tokio::test]
async fn a_cold_push_whose_rules_cannot_be_evaluated_trusts_the_server_unless_it_pushes_everything()
{
    let fixture = ColdFixture::new(cold_room_without_me(), None).await;
    let message = fixture.push_text("hello").await;
    assert!(matches!(
        fixture.decrypt("A", &message).await,
        ColdPush::Clear(_)
    ));

    let rules = pushes_every_encrypted_event();
    let fixture = ColdFixture::new(cold_room_without_me(), Some(rules)).await;
    let message = fixture.push_text("hello").await;
    assert_eq!(fixture.decrypt("A", &message).await, ColdPush::Unevaluated);
}

#[tokio::test]
async fn a_cold_push_in_an_all_messages_room_is_shown_under_a_mentions_default() {
    let rules = with_room_rule(mentions_only_rules(), vec![Action::Notify]);
    let fixture = ColdFixture::new(cold_room_with_members(), Some(rules)).await;
    let message = fixture.push_text("hello").await;

    let ColdPush::Clear(clear) = fixture.decrypt("A", &message).await else {
        panic!("an all-messages room must still notify");
    };
    let clear: Value = serde_json::from_str(&clear).unwrap();
    assert_eq!(clear["content"]["body"], "hello");
    assert_eq!(clear.get(super::NOISY_KEY), None);

    let position = fixture.push("moe.sable.live_location", json!({})).await;
    assert_eq!(fixture.decrypt("A", &position).await, ColdPush::Discard);
}

#[tokio::test]
async fn a_cold_push_whose_rule_rings_is_marked_noisy() {
    let ring = Action::SetTweak(Tweak::Sound("default".into()));
    let rules = with_room_rule(default_rules(), vec![Action::Notify, ring]);
    let fixture = ColdFixture::new(cold_room_with_members(), Some(rules)).await;
    let message = fixture.push_text("ring").await;

    let ColdPush::Clear(clear) = fixture.decrypt("A", &message).await else {
        panic!("a ringing room must notify");
    };
    let clear: Value = serde_json::from_str(&clear).unwrap();
    assert_eq!(clear["content"]["body"], "ring");
    assert_eq!(clear[super::NOISY_KEY], true);
}

#[tokio::test]
async fn a_local_decryption_asks_for_the_key_quietly_only_when_every_encrypted_event_is_pushed() {
    let stranger = OutboundGroupSession::new(
        owned_device_id!("STRANGER"),
        Arc::new(Account::new(user_id!("@sender:example.org")).identity_keys()),
        room_id!("!cold:example.org"),
        EncryptionSettings::default(),
    )
    .unwrap();
    let unknown = encrypted_push(&stranger, "m.room.message", text("hello")).await;

    for (rules, quietly) in [(None, false), (Some(pushes_every_encrypted_event()), true)] {
        let fixture = ColdFixture::new(cold_room_with_members(), rules).await;
        assert_eq!(
            fixture.decrypt_locally(&unknown).await,
            ColdPush::NeedsKey { quietly }
        );
    }
}

async fn fetch(fixture: &ColdFixture, device: &str, event: Value) -> PushFetchView {
    let _mocks = mount_fetch(fixture, &event, false).await;
    let event_id = event["event_id"].as_str().unwrap();
    fixture.fetch_served(device, event_id).await
}

async fn mount_fetch(
    fixture: &ColdFixture,
    event: &Value,
    encrypted: bool,
) -> (MockGuard, MockGuard) {
    let mut event = event.clone();
    event["room_id"] = COLD_ROOM.into();
    let context = fixture
        .server
        .mock_room_event_context()
        .expect_any_access_token()
        .ok(RoomContextResponseTemplate::new(
            TimelineEvent::from_plaintext(raw(&event)),
        ))
        .mount_as_scoped()
        .await;
    let encryption = fixture
        .server
        .mock_room_state_encryption()
        .expect_any_access_token();
    let encryption = if encrypted {
        encryption.encrypted()
    } else {
        encryption.plain()
    };
    (context, encryption.mount_as_scoped().await)
}

#[tokio::test]
async fn a_pushed_event_whose_rules_cannot_be_evaluated_is_still_fetched() {
    let fixture = ColdFixture::new(cold_room_without_me(), None).await;
    let message = message("$unevaluated", SENDER, 1, text("rules unknown"));

    let fetched = fetch(&fixture, "A", message).await;

    assert!(
        matches!(fetched, PushFetchView::Event { .. }),
        "{fetched:?}"
    );
}

#[tokio::test]
async fn an_unevaluated_encrypted_event_is_discarded_when_every_encrypted_event_is_pushed() {
    let rules = pushes_every_encrypted_event();
    let fixture = ColdFixture::new(cold_room_without_me(), Some(rules)).await;
    let message = message("$unevaluated", SENDER, 1, text("rules unknown"));
    let _mocks = mount_fetch(&fixture, &message, true).await;

    let fetched = fixture.fetch_served("A", "$unevaluated").await;

    assert!(matches!(fetched, PushFetchView::Discard), "{fetched:?}");
}

#[tokio::test]
async fn a_pushed_state_change_is_discarded() {
    let rules = with_room_rule(default_rules(), vec![Action::Notify]);
    let fixture = ColdFixture::new(cold_room_with_members(), Some(rules)).await;
    let topic = json!({"type": "m.room.topic", "event_id": "$topic", "state_key": "",
        "sender": SENDER, "origin_server_ts": 1, "content": {"topic": "changed"}});

    let fetched = fetch(&fixture, "A", topic).await;

    assert!(matches!(fetched, PushFetchView::Discard), "{fetched:?}");
}

#[tokio::test]
async fn a_push_in_a_joined_room_is_fetched_without_syncing_account_data() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let _sync = fixture
        .server
        .mock_sliding_sync()
        .ok(ruma::api::client::sync::sync_events::msc4186::Response::new("1".to_owned()))
        .never()
        .mount_as_scoped()
        .await;
    let message = message("$context", SENDER, 1, text("one request"));

    let PushFetchView::Event { event } = fetch(&fixture, "A", message).await else {
        panic!("a push in a joined room must be fetched");
    };
    assert_eq!(event.content["body"], "one request");
}

#[tokio::test]
async fn a_fetched_push_from_an_ignored_sender_is_discarded() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let ignored = [user_id!("@sender:example.org").to_owned()];
    fixture
        .sync_account_data(EventFactory::new().ignored_user_list(ignored))
        .await;

    let fetched = fetch(
        &fixture,
        "A",
        message("$ignored", SENDER, 1, text("ignored")),
    )
    .await;

    assert!(matches!(fetched, PushFetchView::Discard), "{fetched:?}");
}

#[tokio::test]
async fn read_rooms_asks_only_for_the_rooms_still_shown() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let shown = [
        "!read:example.org",
        "!unread:example.org",
        "!left:example.org",
    ];
    let wanted = json!({"timeline_limit": 1, "required_state": [["m.room.create", ""]]});
    let request = json!({
        "conn_id": "read-rooms",
        "room_subscriptions": shown.map(|room| (room, &wanted)).into_iter().collect::<HashMap<_, _>>(),
        "extensions": {"receipts": {"enabled": true, "rooms": ["*"]}},
    });
    let timeline = |id: &str, ts: u64| {
        let latest = message(id, "@bob:example.org", ts, text("hi"));
        json!({"notification_count": 0, "timeline": [latest]})
    };
    post_match(&fixture.server, "/sync$")
        .and(body_json(request))
        .once()
        .json(json!({
            "pos": "1",
            "rooms": {
                "!read:example.org": timeline("$read", 1),
                "!unread:example.org": timeline("$new", 2),
            },
            "extensions": {"receipts": {"rooms": {
                "!read:example.org": {"$read": {"m.read": {"@alice:example.org": {"ts": 1}}}},
            }}},
        }))
        .await;

    let session = fixture.open_session().await;
    let read = session.read_rooms(&shown.map(str::to_owned)).await;

    assert_eq!(read, Some(vec!["!read:example.org".to_owned()]));
}

#[tokio::test]
async fn a_push_is_fetched_while_another_process_holds_the_store() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let _app = FileSessionStore::try_exclusive(cold_push_store_dir(fixture.data_dir.path()))
        .unwrap()
        .unwrap();
    let message = message("$extension", SENDER, 1, text("while the app runs"));

    let PushFetchView::Event { event } = fetch(&fixture, "A", message).await else {
        panic!("a push must be fetched beside the app's process");
    };
    assert_eq!(event.content["body"], "while the app runs");
}

#[tokio::test]
async fn an_event_id_only_push_is_fetched_in_the_shape_of_a_rich_payload() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let message = message("$fetched", SENDER, 1, text("fetched by id"));

    let PushFetchView::Event { event } = fetch(&fixture, "A", message.clone()).await else {
        panic!("a push that names only its event must be fetched");
    };
    let payload = serde_json::to_value(&event).unwrap();
    assert_eq!(payload["type"], "m.room.message");
    assert_eq!(payload["content"]["body"], "fetched by id");
    assert_eq!(payload["sender"], SENDER);
    assert_ne!(event.room_name, "");
    assert!(!event.noisy);

    assert!(matches!(
        fetch(&fixture, "OTHER", message).await,
        PushFetchView::Unavailable
    ));
}

#[tokio::test]
async fn an_ios_push_recovers_a_missing_key_from_backup() {
    push_backup_recovery(false).await;
}

#[tokio::test]
async fn an_android_push_recovers_a_missing_key_from_backup() {
    push_backup_recovery(true).await;
}

async fn push_backup_recovery(cached: bool) {
    let mut fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let sender = fixture.server.client_builder().build().await;
    let outbound = shared_room_key(&sender).await;
    let machine = sender.olm_machine_for_testing().await;
    let inbound = machine
        .as_ref()
        .unwrap()
        .store()
        .get_inbound_group_session(room_id!("!cold:example.org"), outbound.session_id())
        .await
        .unwrap()
        .unwrap();
    let backup_key = BackupDecryptionKey::new();
    let public_key = backup_key.megolm_v1_public_key();
    let encrypted_key = public_key.encrypt(inbound).await.unwrap();
    get_match(&fixture.server, "/room_keys/version$")
        .json(json!({
            "algorithm": "m.megolm_backup.v1.curve25519-aes-sha2",
            "auth_data": {"public_key": public_key.to_base64()},
            "version": "1", "count": 1, "etag": "1"
        }))
        .await;
    let backup = Mock::given(method("GET"))
        .and(path_regex("/room_keys/keys/.+/.+$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(encrypted_key))
        .expect(1)
        .mount_as_scoped(fixture.server.server())
        .await;
    let client = fixture.client.take().unwrap();
    client
        .olm_machine_for_testing()
        .await
        .as_ref()
        .unwrap()
        .backup_machine()
        .save_decryption_key(Some(backup_key), Some("1".to_owned()))
        .await
        .unwrap();
    drop(client);

    let content = text("recovered while closed");
    let message = encrypted_push(&outbound, "m.room.message", content).await;
    let message: Value = serde_json::from_str(&message).unwrap();
    let _fetch = mount_fetch(&fixture, &message, true).await;
    post_match(&fixture.server, "/sync$")
        .and(body_partial_json(json!({"conn_id": "encryption"})))
        .with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"pos": "1"}))
                .set_delay(Duration::from_millis(50)),
        )
        .await;

    let session = if cached {
        session(&fixture).await
    } else {
        fixture.open_session().await
    };
    let fetched = session.fetch("$cold").await;
    let PushFetchView::Event { event } = fetched else {
        panic!("unexpected notification: {fetched:?}");
    };
    assert_eq!(event.event_type, "m.room.message");
    assert_eq!(event.content["body"], "recovered while closed");
    drop(session);
    drop(backup);
}

#[tokio::test]
async fn a_fetched_mention_is_noisy() {
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let mut content = text("alice?");
    content["m.mentions"] = json!({"user_ids": [ALICE]});
    let message = message("$mention", SENDER, 1, content);

    let PushFetchView::Event { event } = fetch(&fixture, "A", message).await else {
        panic!("a mention must notify");
    };
    assert!(event.noisy);
}

#[rstest]
#[case::one_to_one(&[ALICE, SENDER], true, true)]
#[case::grown(&[ALICE, SENDER, "@guest:example.org"], true, false)]
#[case::unmarked_pair(&[ALICE, SENDER], false, false)]
#[tokio::test]
async fn only_a_one_to_one_direct_chat_is_direct(
    #[case] members: &[&str],
    #[case] marked: bool,
    #[case] expected: bool,
) {
    let factory = cold_factory();
    let joined = members.iter().map(|id| {
        let member = <&UserId>::try_from(*id).unwrap();
        factory.member(member).into()
    });
    let room = JoinedRoomBuilder::new(room_id!("!cold:example.org"))
        .add_state_bulk(joined)
        .set_joined_members_count(u32::try_from(members.len()).unwrap());
    let fixture = ColdFixture::new(room, None).await;
    if marked {
        let sender = user_id!("@sender:example.org").to_owned();
        let direct = factory
            .direct()
            .add_user(sender, room_id!("!cold:example.org"));
        fixture.sync_account_data(direct).await;
    }
    mount_thumbnails(&fixture, 0..).await;

    let media = media(&fixture, None).await;

    assert_eq!(media.direct, Some(expected));
}

#[tokio::test]
async fn a_message_sent_as_a_profile_shows_the_profile_in_its_notification() {
    let fixture = ColdFixture::new(media_room(None), None).await;
    let thumbnails = mount_thumbnails(&fixture, 0..=2).await;
    let content = json!({"msgtype": "m.text", "body": "Cat: hi", "format": "org.matrix.custom.html",
        "formatted_body": "<strong data-mx-profile-fallback>Cat: </strong>hi",
        "com.beeper.per_message_profile": {"id": "cat", "displayname": "Cat",
            "avatar_url": "mxc://example.org/cat", "has_fallback": true}});

    let media = media(&fixture, Some(&content)).await;

    assert_eq!(media.sender_name, "Cat");
    assert_eq!(media.sender_profile.as_deref(), Some("cat"));
    assert_eq!(
        std::fs::read(media.sender.as_deref().unwrap()).unwrap(),
        thumbnails["cat"]
    );
    assert_eq!(
        std::fs::read(media.room.as_deref().unwrap()).unwrap(),
        thumbnails["lounge"]
    );
    assert_eq!(super::push_preview(&content).as_deref(), Some("hi"));
}

#[tokio::test]
async fn a_room_with_media_previews_off_gets_no_push_image() {
    let off = json!({"type": "m.media_preview_config", "content": {"media_previews": "off"}});
    let fixture = ColdFixture::new(media_room(Some(raw(&off))), None).await;
    mount_thumbnails(&fixture, 0..=1).await;
    let image = json!({"msgtype": "m.image", "body": "cat.png", "url": "mxc://example.org/cat"});

    let media = media(&fixture, Some(&image)).await;
    assert!(media.image.is_none());
    assert!(media.sender.is_some());
}

fn media_room(account_data: Option<Raw<AnyRoomAccountDataEvent>>) -> JoinedRoomBuilder {
    let factory = cold_factory();
    let me = factory.member(user_id!("@alice:example.org"));
    let sender = factory.member(user_id!("@sender:example.org"));
    let avatar = factory.room_avatar();
    let room = JoinedRoomBuilder::new(room_id!("!cold:example.org"))
        .add_state_event(
            me.display_name("Alice")
                .avatar_url(mxc_uri!("mxc://example.org/me")),
        )
        .add_state_event(sender.avatar_url(mxc_uri!("mxc://example.org/face")))
        .add_state_event(avatar.url(mxc_uri!("mxc://example.org/lounge")))
        .add_state_event(factory.power_levels());
    match account_data {
        Some(event) => room.add_account_data(event),
        None => room,
    }
}

async fn mount_thumbnails(
    fixture: &ColdFixture,
    times: impl Into<Times> + Clone,
) -> HashMap<&'static str, Vec<u8>> {
    let mut thumbnails = HashMap::new();
    for media in ["face", "lounge", "me", "cat"] {
        let png = [b"\x89PNG\r\n\x1a\n".as_slice(), media.as_bytes()].concat();
        get(&fixture.server, format!("{THUMBNAIL}/{media}"))
            .times(times.clone())
            .with(ResponseTemplate::new(200).set_body_bytes(png.clone()))
            .await;
        thumbnails.insert(media, png);
    }
    thumbnails
}

const THUMBNAIL: &str = "/_matrix/client/v1/media/thumbnail/example.org";

async fn media(fixture: &ColdFixture, content: Option<&Value>) -> super::PushMedia {
    session(fixture)
        .await
        .media(Some(SENDER), None, None, content, deadline_in(5))
        .await
}

#[tokio::test]
async fn a_nickname_avatar_wins_over_the_senders_own() {
    let fixture = ColdFixture::new(media_room(None), None).await;
    let thumbnails = mount_thumbnails(&fixture, 0..=2).await;
    let encrypted = json!({
        "url": "mxc://example.org/secret", "v": "v2", "iv": "iv",
        "hashes": {"sha256": "hash"}, "key": {"k": "key"},
    });
    for (avatar_url, expected) in [
        (json!("mxc://example.org/cat"), Some("cat")),
        (json!(null), None),
        (encrypted, Some("face")),
    ] {
        let overrides = json!({SENDER: {"avatar_url": avatar_url}});
        fixture
            .sync_account_data(raw(
                &json!({"type": "m.profile_overrides", "content": overrides}),
            ))
            .await;
        let session = session(&fixture).await;

        let own = Some("mxc://example.org/face");
        let media = session
            .media(Some(SENDER), None, own, None, deadline_in(5))
            .await;

        assert_eq!(
            media.sender.map(|path| std::fs::read(path).unwrap()),
            expected.map(|name| thumbnails[name].clone())
        );
        assert_eq!(
            media.sender_avatar_issue,
            expected.is_none().then_some("no_url")
        );
    }
}

#[tokio::test]
async fn slow_room_and_message_pictures_keep_the_sender_avatar_and_room_name() {
    let fixture = ColdFixture::new(media_room(None), None).await;
    for (media, delay) in [("face", 0), ("me", 0), ("lounge", 30), ("cat", 30)] {
        get(&fixture.server, format!("{THUMBNAIL}/{media}"))
            .with(
                ResponseTemplate::new(200)
                    .set_body_bytes(b"\x89PNG\r\n\x1a\n".as_slice())
                    .set_delay(Duration::from_secs(delay)),
            )
            .await;
    }
    let session = session(&fixture).await;
    let content = json!({"msgtype": "m.image", "body": "cat.png", "url": "mxc://example.org/cat"});
    let deadline = deadline_in(1);

    let media = tokio::time::timeout_at(
        deadline,
        session.media(Some(SENDER), None, None, Some(&content), deadline),
    )
    .await
    .expect("the downloads must give up before the caller's deadline");

    assert!(media.sender.is_some());
    assert!(media.sender_avatar_issue.is_none());
    assert!(media.room.is_none());
    assert!(media.image.is_none());
    assert!(media.room_name.is_some());
}

#[tokio::test]
async fn a_spent_push_budget_skips_the_downloads() {
    let fixture = ColdFixture::new(media_room(None), None).await;
    get(&fixture.server, format!("{THUMBNAIL}/face"))
        .with(ResponseTemplate::new(200).set_delay(Duration::from_secs(30)))
        .await;
    let session = session(&fixture).await;
    let deadline = Instant::now() + Duration::from_millis(100);

    let media = timeout(
        Duration::from_secs(1),
        session.media(Some(SENDER), None, None, None, deadline),
    )
    .await
    .expect("time spent before the media step counts against it");

    assert!(media.sender.is_none());
    assert_eq!(media.sender_avatar_issue, Some("timeout"));
}

async fn session(fixture: &ColdFixture) -> PushSession {
    super::cold_push_session(fixture.data_dir.path(), ALICE, "A", COLD_ROOM)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_push_sender_sharing_a_name_with_another_member_is_told_apart() {
    let factory = cold_factory();
    let sender = factory.member(user_id!("@sender:example.org"));
    let other = factory.member(user_id!("@other:example.org"));
    let room = JoinedRoomBuilder::new(room_id!("!cold:example.org"))
        .add_state_event(factory.member(user_id!("@alice:example.org")))
        .add_state_event(sender.display_name("Sam"))
        .add_state_event(other.display_name("Sam"))
        .add_state_event(factory.power_levels());
    let fixture = ColdFixture::new(room, None).await;
    let session = session(&fixture).await;
    let profile = json!({"body": "hi", "com.beeper.per_message_profile": {"id": "cat", "displayname": "Cat"}});

    for (sender, name, content, expected) in [
        (SENDER, "Sam", None, "Sam (@sender:example.org)"),
        (SENDER, "Sam", Some(&profile), "Cat"),
        (ALICE, "Alice", None, "Alice"),
    ] {
        let shown = session.sender_name(Some(sender), Some(name), content).await;
        assert_eq!(shown, expected);
    }
}

#[tokio::test]
async fn push_sender_names_follow_plain_and_sealed_profile_overrides() {
    const STABLE: &str = "m.profile_overrides";
    const UNSTABLE: &str = "org.matrix.msc4529.profile_overrides";
    let named = |name: Option<&str>| json!({SENDER: {"displayname": name}});
    let fixture = ColdFixture::new(cold_room_with_members(), None).await;
    let key = AccountDataKey::generate().unwrap();
    let seal = |name: &str| key.seal(UNSTABLE, &named(Some(name))).unwrap();
    fixture
        .sync_account_data(raw(&json!({"type": UNSTABLE, "content": seal("Locked")})))
        .await;
    assert_eq!(
        session(&fixture)
            .await
            .sender_name(Some(SENDER), Some("Payload"), None)
            .await,
        "Payload"
    );
    cache_key(fixture.client.as_ref().unwrap(), &key).await;
    for (event_type, content, expected) in [
        (UNSTABLE, named(Some("Mum")), "Mum"),
        (UNSTABLE, seal("Dad"), "Dad"),
        (STABLE, named(Some("Friend")), "Friend"),
        (STABLE, named(None), SENDER),
        (STABLE, named(Some("\u{200b}\u{2800}")), SENDER),
        (STABLE, json!({}), "Payload"),
    ] {
        fixture
            .sync_account_data(raw(&json!({"type": event_type, "content": content})))
            .await;
        let session = session(&fixture).await;
        assert_eq!(
            session
                .sender_name(Some(SENDER), Some("Payload"), None)
                .await,
            expected
        );
        assert_eq!(
            session
                .sender_name(Some("@nobody:example.org"), None, None)
                .await,
            "@nobody:example.org"
        );
        drop(session);
        let media = self::session(&fixture)
            .await
            .media(Some(SENDER), Some("Payload"), None, None, deadline_in(5))
            .await;
        assert_eq!(media.sender_name, expected);
    }
}

async fn mount_notified_event(fixture: &ColdFixture, thread_root: Option<&EventId>) {
    let message = cold_factory()
        .text_msg("hi")
        .event_id(event_id!("$notified"));
    let message = match thread_root {
        Some(root) => message.in_thread(root, root),
        None => message,
    };
    fixture
        .server
        .mock_room_event()
        .expect_access_token("test-token")
        .match_event_id()
        .ok(message.into_event())
        .mount()
        .await;
}

#[rstest]
#[tokio::test]
async fn a_notification_reply_sends_the_text_then_reads_the_main_timeline(
    #[values(false, true)] selected: bool,
) {
    let fixture = ColdFixture::new(media_room(None), None).await;
    Mock::given(method("GET"))
        .and(path_regex(r"/account_data/"))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(json!({"errcode": "M_NOT_FOUND", "error": "not found"})),
        )
        .with_priority(10)
        .mount(fixture.server.server())
        .await;
    let mut expected = text("on my way");
    if selected {
        let chosen = json!({"associations": {COLD_ROOM: {"profileId": "kris"}}});
        let profiles = json!({"profiles": [{"id": "kris", "displayname": "Kris",
            "avatar_url": "mxc://example.org/face"}]});
        for (event_type, content) in [
            ("fyi.cisnt.permessageprofile.roomassociation", chosen),
            ("fi.mau.msc4461.per_message_profiles.v3", profiles),
        ] {
            let event_type = event_type.replace('.', "\\.");
            get_match(&fixture.server, format!("/account_data/{event_type}$"))
                .json(content)
                .await;
        }
        expected[crate::personas::PER_MESSAGE_PROFILE] =
            json!({"id": "kris", "displayname": "Kris"});
    }
    let thumbnails = mount_thumbnails(&fixture, 0..=1).await;
    mount_notified_event(&fixture, None).await;
    fixture
        .server
        .mock_room_state_encryption()
        .expect_access_token("test-token")
        .plain()
        .mount()
        .await;
    put_match(
        &fixture.server,
        r"^/_matrix/client/v3/rooms/.*/send/m\.room\.message/reply-1$",
    )
    .and(body_partial_json(expected))
    .once()
    .json(json!({"event_id": "$reply"}))
    .await;
    fixture
        .server
        .mock_send_receipt(ReceiptType::Read)
        .expect_access_token("test-token")
        .match_thread(ReceiptThread::Main)
        .match_event_id(event_id!("$notified"))
        .ok()
        .expect(1)
        .mount()
        .await;
    fixture
        .server
        .mock_send_receipt(ReceiptType::FullyRead)
        .expect_access_token("test-token")
        .match_event_id(event_id!("$notified"))
        .ok()
        .expect(1)
        .mount()
        .await;

    let sent = session(&fixture)
        .await
        .reply("on my way", "reply-1", "$notified", false)
        .await
        .unwrap();

    assert_eq!(sent.text, "on my way");
    let profile = sent.profile.map(|profile| {
        let avatar = std::fs::read(profile.avatar.unwrap()).unwrap();
        (profile.id, profile.name, avatar)
    });
    let kris = (
        "kris".to_owned(),
        "Kris".to_owned(),
        thumbnails["face"].clone(),
    );
    assert_eq!(profile, selected.then_some(kris));
}

#[tokio::test]
async fn a_notification_mark_read_stays_in_the_events_thread_and_privacy() {
    let fixture = ColdFixture::new(media_room(None), None).await;
    let root = event_id!("$root");
    mount_notified_event(&fixture, Some(root)).await;
    fixture
        .server
        .mock_send_receipt(ReceiptType::ReadPrivate)
        .expect_access_token("test-token")
        .match_thread(ReceiptThread::Thread(root.to_owned()))
        .match_event_id(event_id!("$notified"))
        .ok()
        .expect(1)
        .mount()
        .await;
    fixture
        .server
        .mock_send_receipt(ReceiptType::FullyRead)
        .ok()
        .expect(0)
        .mount()
        .await;

    assert!(session(&fixture).await.mark_read("$notified", true).await);
}

static OAUTH_USER: LazyLock<String> = LazyLock::new(|| mock_session_meta().user_id.to_string());
static OAUTH_DEVICE: LazyLock<String> = LazyLock::new(|| mock_session_meta().device_id.to_string());

fn oauth_session(server: &MatrixMockServer) -> PersistedSession {
    let tokens = mock_prev_session_tokens_with_refresh();
    PersistedSession {
        oauth_issuer: None,
        oauth_redirect_uri: None,
        resolved_homeserver: Some(server.uri().parse().unwrap()),
        homeserver: server.uri(),
        credentials: Credentials::oauth(oauth::mock_session(tokens)),
    }
}

/// The store of one login that a client already set up, in the single-session layout.
struct ColdStore {
    _data_dir: TempDir,
    dir: PathBuf,
    sessions: FileSessionStore,
}

impl ColdStore {
    async fn new(persisted: &PersistedSession) -> Self {
        let data_dir = tempfile::tempdir().unwrap();
        let dir = cold_push_store_dir(data_dir.path());
        let seeded = restored(dir.to_str().unwrap(), persisted).await;
        seeded
            .encryption()
            .wait_for_e2ee_initialization_tasks()
            .await;
        drop(seeded);
        let sessions = FileSessionStore::new(&dir);
        sessions
            .save(serde_json::to_vec(persisted).unwrap())
            .await
            .unwrap();
        Self {
            _data_dir: data_dir,
            dir,
            sessions,
        }
    }

    async fn oauth_client(&self) -> Option<PushClient> {
        restore_push_client(&self.dir, &OAUTH_USER, &OAUTH_DEVICE).await
    }

    async fn saved(&self) -> Vec<u8> {
        self.sessions.load().await.unwrap().unwrap()
    }
}

async fn request_count(server: &MatrixMockServer) -> usize {
    server.server().received_requests().await.unwrap().len()
}

/// The seeding client keeps fetching keys in the background after it is dropped, so
/// a count taken right away would also take in those late requests.
async fn settled_request_count(server: &MatrixMockServer) -> usize {
    let mut count = request_count(server).await;
    loop {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let now = request_count(server).await;
        if now == count {
            return count;
        }
        count = now;
    }
}

async fn saved_refresh_token(store_dir: &Path) -> String {
    let saved = FileSessionStore::new(store_dir).load().await.unwrap();
    let (accounts, _) =
        AccountRegistry::from_bytes(&saved.unwrap(), store_dir.to_str().unwrap()).unwrap();
    let account = &accounts.accounts[0];
    let credentials = &account.session.credentials;
    LoginTokens::new(store_dir)
        .read(&account.account_id, &credentials.device_id())
        .unwrap()
        .unwrap_or_else(|_| credentials.tokens())
        .refresh_token
        .unwrap()
}

/// Notifies once the token request reaches the server.
struct Refresh(Arc<Notify>, ResponseTemplate);

impl Respond for Refresh {
    fn respond(&self, _: &Request) -> ResponseTemplate {
        self.0.notify_one();
        self.1.clone()
    }
}

async fn mount_oauth_refresh(
    server: &MatrixMockServer,
    expected: u64,
    delay: Duration,
) -> Arc<Notify> {
    server.oauth().mock_server_metadata().ok().mount().await;
    let requested = Arc::new(Notify::new());
    let tokens = json!({"access_token": "new-access", "expires_in": 300,
        "refresh_token": "new-refresh", "token_type": "Bearer"});
    let answer = ResponseTemplate::new(200)
        .set_body_json(tokens)
        .set_delay(delay);
    post(server, "/oauth2/token")
        .times(expected)
        .with(Refresh(requested.clone(), answer))
        .await;
    requested
}

async fn mount_whoami(server: &MatrixMockServer) {
    get(server, "/_matrix/client/v3/account/whoami")
        .and(header("authorization", "Bearer prev-access-token"))
        .refuse(401, "M_UNKNOWN_TOKEN")
        .await;
    get(server, "/_matrix/client/v3/account/whoami")
        .and(header("authorization", "Bearer new-access"))
        .json(json!({"user_id": &*OAUTH_USER, "device_id": &*OAUTH_DEVICE}))
        .await;
}

#[tokio::test]
async fn a_cold_push_never_uses_embedded_tokens_when_the_login_file_is_corrupt() {
    let server = versioned_server().await;
    let store = ColdStore::new(&oauth_session(&server)).await;
    let saved = store.saved().await;
    let logins = LoginTokens::new(&store.dir);
    let repaired = matrix_sdk::SessionTokens {
        access_token: "repaired-access".to_owned(),
        refresh_token: Some("repaired-refresh".to_owned()),
    };
    logins.save("a1", &OAUTH_DEVICE, &repaired).unwrap();
    let path = std::fs::read_dir(store.dir.join("login-tokens"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.extension()
                .is_some_and(|extension| extension == "tokens")
        })
        .unwrap();
    std::fs::write(&path, b"corrupt tokens").unwrap();
    let requests = settled_request_count(&server).await;

    assert!(store.oauth_client().await.is_none());
    assert_eq!(request_count(&server).await, requests);
    assert_eq!(store.saved().await, saved);
    assert_eq!(std::fs::read(path).unwrap(), b"corrupt tokens");

    logins.save("a1", &OAUTH_DEVICE, &repaired).unwrap();
    let client = store.oauth_client().await.unwrap();
    assert_eq!(client.session_tokens().unwrap(), repaired);
    assert_eq!(store.saved().await, saved);
}

#[tokio::test]
async fn a_cold_push_saves_the_tokens_it_refreshes() {
    let server = versioned_server().await;
    let store = ColdStore::new(&oauth_session(&server)).await;
    mount_oauth_refresh(&server, 1, Duration::ZERO).await;
    mount_whoami(&server).await;

    let client = store.oauth_client().await.unwrap();
    client.retry(|| client.whoami()).await.unwrap();

    assert_eq!(saved_refresh_token(&store.dir).await, "new-refresh");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cold_push_cut_short_still_saves_the_rotated_tokens() {
    let server = versioned_server().await;
    let store = ColdStore::new(&oauth_session(&server)).await;
    let requested = mount_oauth_refresh(&server, 1, Duration::from_millis(500)).await;
    mount_whoami(&server).await;

    let cold_dir = store.dir.clone();
    tokio::task::spawn_blocking(move || {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(super::settle_refreshes(async {
                // The push ends while its refresh is still on the wire.
                tokio::select! {
                    () = requested.notified() => {}
                    () = async {
                        let client = restore_push_client(&cold_dir, &OAUTH_USER, &OAUTH_DEVICE)
                            .await
                            .unwrap();
                        let _ = client.retry(|| client.whoami()).await;
                    } => panic!("the push finished before its refresh"),
                }
            }));
    })
    .await
    .unwrap();

    assert_eq!(saved_refresh_token(&store.dir).await, "new-refresh");
}

#[tokio::test]
async fn a_cold_push_failure_with_a_live_token_does_not_rotate_it() {
    let server = versioned_server().await;
    let store = ColdStore::new(&oauth_session(&server)).await;
    get(&server, "/_matrix/client/v3/account/whoami")
        .json(json!({"user_id": &*OAUTH_USER, "device_id": &*OAUTH_DEVICE}))
        .await;
    mount_oauth_refresh(&server, 0, Duration::ZERO).await;

    let client = store.oauth_client().await.unwrap();
    client
        .retry(|| async { Err::<(), _>("the room key has not arrived") })
        .await
        .unwrap_err();

    assert_eq!(saved_refresh_token(&store.dir).await, "prev-refresh-token");
}

#[tokio::test]
async fn a_push_client_never_refreshes_a_password_session() {
    let server = versioned_server().await;
    let persisted: PersistedSession = serde_json::from_value(json!({
        "homeserver": server.uri(), "resolved_homeserver": server.uri(),
        "credentials": {"kind": "password", "user_id": ALICE,
            "device_id": "A", "access_token": "old-access", "refresh_token": "old-refresh"}
    }))
    .unwrap();
    let store = ColdStore::new(&persisted).await;
    let saved = store.saved().await;
    get(&server, "/_matrix/client/v3/account/whoami")
        .refuse(401, "M_UNKNOWN_TOKEN")
        .await;
    post(&server, "/_matrix/client/v3/refresh")
        .times(0)
        .json(json!({"access_token": "new", "refresh_token": "new"}))
        .await;

    let client = restore_push_client(&store.dir, ALICE, "A").await.unwrap();
    client.retry(|| client.whoami()).await.unwrap_err();

    assert_eq!(store.saved().await, saved);
}

struct SharedLogin {
    login: SavedLogin,
    core: Arc<Core>,
}

impl SharedLogin {
    async fn new() -> Self {
        let server = versioned_server().await;
        mount_oauth_refresh(&server, 1, Duration::ZERO).await;
        mount_whoami(&server).await;
        let session = oauth_session(&server);
        let login = SavedLogin::with_session(server, session).await;
        let core = login.core();
        core.accounts().await.unwrap();
        Self { login, core }
    }

    async fn app_client(&self) -> Client {
        let account = &self.login.account;
        self.core.open_saved_account(account).await.unwrap()
    }

    async fn push_client(&self) -> PushClient {
        super::cold::open_push_client(
            &self.login.store_dir,
            &OAUTH_USER,
            &OAUTH_DEVICE,
            RoomLoadSettings::default(),
        )
        .await
        .unwrap()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_app_picks_up_the_tokens_a_push_client_refreshed() {
    let shared = SharedLogin::new().await;
    let app = shared.app_client().await;
    let push = shared.push_client().await;
    let store_dir = &shared.login.store_dir;
    let registry = std::fs::read(store_dir.join("session.json")).unwrap();

    push.retry(|| push.whoami()).await.unwrap();
    assert_eq!(saved_refresh_token(store_dir).await, "new-refresh");
    assert_eq!(
        std::fs::read(store_dir.join("session.json")).unwrap(),
        registry
    );

    app.oauth().refresh_access_token().await.unwrap();
    assert_eq!(
        app.session_tokens().unwrap().refresh_token.as_deref(),
        Some("new-refresh")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_push_client_picks_up_the_tokens_the_app_refreshed() {
    let shared = SharedLogin::new().await;
    let app = shared.app_client().await;
    let push = shared.push_client().await;

    app.oauth().refresh_access_token().await.unwrap();
    assert_eq!(
        saved_refresh_token(&shared.login.store_dir).await,
        "new-refresh"
    );

    push.retry(|| push.whoami()).await.unwrap();
    assert_eq!(
        push.session_tokens().unwrap().refresh_token.as_deref(),
        Some("new-refresh")
    );
}

#[rstest]
#[case::text("m.room.message", json!({"msgtype": "m.text", "body": "hello"}))]
#[case::image(
    "m.room.message",
    json!({"msgtype": "m.image", "body": "cat.png", "url": "mxc://example.org/2"})
)]
#[case::gallery(
    "m.room.message",
    json!({"msgtype": "dm.filament.gallery", "body": "", "itemtypes": [
        {"itemtype": "m.image", "body": "cat.png", "url": "mxc://example.org/3"}
    ]})
)]
#[case::encrypted(
    "m.room.encrypted",
    json!({"algorithm": "m.megolm.v1.aes-sha2", "ciphertext": "x", "sender_key": "k", "device_id": "D", "session_id": "s"})
)]
#[case::sticker(
    "m.sticker",
    json!({"body": "wave", "url": "mxc://example.org/1", "info": {"w": 1, "h": 1, "mimetype": "image/png", "size": 1}})
)]
#[case::reaction("m.reaction", reaction_to("$0:example.org"))]
#[case::poll(
    "org.matrix.msc3381.poll.start",
    json!({"org.matrix.msc3381.poll.start": {
        "question": {"org.matrix.msc1767.text": "Lunch?"},
        "answers": [{"id": "a", "org.matrix.msc1767.text": "Yes"}]
    }})
)]
#[case::topic("m.room.topic", json!({"topic": "hi"}))]
fn every_notifiable_event_says_something(#[case] event_type: &str, #[case] content: Value) {
    let body = describe(&event(&json!({
        "type": event_type, "content": content, "event_id": "$1:example.org",
        "sender": ALICE, "origin_server_ts": 0,
    })));
    assert!(
        !body.is_empty(),
        "the notification would read as a bare sender name"
    );
}

#[tokio::test]
async fn native_rtc_invites_use_validated_receiver_presentation() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    let room_id = room_id!("!push-call:example.org");
    let own = client.user_id().unwrap().to_owned();
    let sender = user_id!("@caller:example.org");
    let factory = EventFactory::new().room(room_id).sender(sender);
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.member(&own))
        .add_state_event(factory.member(sender))
        .add_state_event(factory.power_levels());
    let room = server.sync_room(&client, room).await;
    let now = u64::from(MilliSecondsSinceUnixEpoch::now().get());
    let event = json!({
        "type":"m.rtc.invite", "event_id":"$push-invite", "room_id":room_id,
        "sender":sender, "origin_server_ts":now - 5_000,
        "sticky":{"duration_ms":300_000},
        "content":{"slot_id":"m.call#room", "sticky_key":"m.call#room",
            "sender_ts":now - 5_000,"lifetime":90_000,
            "notification_type":"ring", "m.mentions":{"user_ids":[own]}}
    });
    for withdrawn in [false, true] {
        let mut events = vec![event.clone()];
        if withdrawn {
            let mut withdrawal = event.clone();
            withdrawal["event_id"] = "$withdrawal".into();
            withdrawal["origin_server_ts"] = now.into();
            withdrawal["content"] = json!({"sticky_key":"m.call#room"});
            events.push(withdrawal);
        }
        let response = json!({"pos":"push-state", "rooms":{room_id.as_str():{
            "initial":true,"required_state":[{
                "type":"m.rtc.slot","state_key":"m.call#room","event_id":"$slot",
                "sender":sender,"origin_server_ts":now - 10_000,
                "content":{"status":"open","application":{"type":"m.call"}}
            }]
        }},"extensions":{"org.matrix.msc4354.sticky_events":{
            "next_batch":"push-sticky","rooms":{room_id.as_str():{"events":events}}
        }}});
        let guard = Mock::given(method("POST"))
            .and(path_regex("/sync$"))
            .respond_with(ResponseTemplate::new(200).set_body_json(response))
            .mount_as_scoped(server.server())
            .await;
        let prepared = super::cold::prepared_push_event(&room, &event.to_string(), true).await;
        if withdrawn {
            assert_eq!(prepared, ColdPush::Discard);
        } else {
            let ColdPush::Clear(clear) = prepared else {
                panic!("active invitation must notify");
            };
            let clear: Value = serde_json::from_str(&clear).unwrap();
            assert_eq!(clear["content"]["notification_type"], "ring");
            assert_eq!(clear["content"]["body"], "Call started");
            assert!(clear["content"]["lifetime"].as_u64().unwrap() <= 85_000);
            assert_eq!(clear[super::NOISY_KEY], true);
        }
        drop(guard);
    }
    assert_eq!(event["content"]["notification_type"], "ring");
}

#[test]
fn only_mentions_and_direct_messages_want_a_banner() {
    let view = |event: bool, mention: bool, is_direct: bool| crate::protocol::NotificationView {
        user_id: user_id!("@ada:example.org").to_owned(),
        room_id: room_id!("!room:example.org").to_owned(),
        event_id: event.then(|| event_id!("$event").to_owned()),
        room_name: "Room".to_owned(),
        room_avatar_url: None,
        is_direct,
        encrypted: false,
        sender: user_id!("@bob:example.org").to_owned(),
        sender_name: None,
        sender_avatar_url: None,
        body: "hi".to_owned(),
        emotes: Vec::new(),
        mention,
        noisy: None,
    };

    assert!(view(true, true, false).wants_banner());
    assert!(view(true, false, true).wants_banner());
    assert!(!view(true, false, false).wants_banner());
    assert!(!view(false, true, true).wants_banner());
}

const SLIDING_SYNC_PATH: &str = "/_matrix/client/unstable/org.matrix.simplified_msc3575/sync";
const SYNCED: &str = "$synced";

/// The push sync's connection answers with `response`; every other connection with nothing.
async fn mount_push_sync(server: &MatrixMockServer, response: ResponseTemplate) {
    Mock::given(method("POST"))
        .and(path(SLIDING_SYNC_PATH))
        .and(body_partial_json(json!({"conn_id": "push-sync"})))
        // A push must not report the user online.
        .and(query_param("set_presence", "offline"))
        .respond_with(response)
        .with_priority(2)
        .mount(server.server())
        .await;
    post(server, SLIDING_SYNC_PATH)
        .json(json!({"pos": "0"}))
        .await;
}

fn synced_room(timeline: &[Value]) -> ResponseTemplate {
    ResponseTemplate::new(200).set_body_json(json!({
        "pos": "1",
        "rooms": {COLD_ROOM: {"initial": true, "timeline": timeline}}
    }))
}

fn synced_push() -> ResponseTemplate {
    synced_room(&[message(SYNCED, "@bob:example.org", 1, text("hello"))])
}

fn deadline_in(seconds: u64) -> Instant {
    Instant::now() + Duration::from_secs(seconds)
}

async fn push_sync(
    store_dir: &Path,
    user_id: &str,
    device_id: &str,
    event_id: Option<&str>,
    deadline: Instant,
) -> bool {
    let room_id = RoomId::parse(COLD_ROOM).unwrap();
    let event_id = event_id.map(|id| EventId::parse(id).unwrap());
    super::cold::sync_room(
        store_dir,
        user_id,
        device_id,
        &room_id,
        event_id.as_deref(),
        deadline,
    )
    .await
}

async fn app_finds(account: &PersistedAccount, event_id: &EventId) -> bool {
    let client = restored(&account.store_id, &account.session).await;
    let room_id = RoomId::parse(COLD_ROOM).unwrap();
    let (room, _drop) = client.event_cache().unwrap().room(&room_id).await.unwrap();
    room.find_event(event_id).await.unwrap().is_some()
}

fn stalled() -> ResponseTemplate {
    ResponseTemplate::new(200)
        .set_body_json(json!({"pos": "1"}))
        .set_delay(Duration::from_secs(60))
}

/// Resolves once the push sync holds the store.
async fn store_taken(store_id: &str) {
    while timeout(Duration::from_millis(10), store_lease(store_id))
        .await
        .is_ok()
    {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn a_cold_push_sync_leaves_the_pushed_event_in_the_event_cache_without_the_room_list() {
    let login = SavedLogin::new().await;
    mount_push_sync(&login.server, synced_push()).await;

    assert!(login.push_sync(Some(SYNCED), deadline_in(20)).await);

    let requests = login.server.server().received_requests().await.unwrap();
    for request in requests {
        let body: Value = serde_json::from_slice(&request.body).unwrap_or_default();
        if body["conn_id"] == "push-sync" {
            assert!(
                body["lists"]
                    .as_object()
                    .is_none_or(serde_json::Map::is_empty),
                "only the pushed room is synced: {body}"
            );
        }
    }
    assert!(app_finds(&login.account, event_id!("$synced")).await);
}

#[tokio::test]
async fn an_update_without_the_pushed_event_does_not_complete_a_push_sync() {
    let login = SavedLogin::new().await;
    // Another message and a receipt for it, but not the pushed event.
    let other = message("$other", "@bob:example.org", 1, text("earlier"));
    let receipt_only = ResponseTemplate::new(200).set_body_json(json!({
        "pos": "1",
        "rooms": {COLD_ROOM: {"initial": true, "timeline": [other]}},
        "extensions": {"receipts": {"rooms": {COLD_ROOM: {"type": "m.receipt", "content": {
            "$other": {"m.read": {"@bob:example.org": {"ts": 1}}}
        }}}}}
    }));
    mount_push_sync(&login.server, receipt_only).await;

    assert!(!login.push_sync(Some(SYNCED), deadline_in(6)).await);
    assert!(app_finds(&login.account, event_id!("$other")).await);
}

#[tokio::test]
async fn a_push_without_an_event_id_completes_on_the_rooms_first_timeline_update() {
    let login = SavedLogin::new().await;
    mount_push_sync(&login.server, synced_push()).await;

    assert!(login.push_sync(None, deadline_in(20)).await);
}

#[tokio::test]
async fn a_push_sync_stops_and_frees_the_store_by_its_deadline() {
    let login = SavedLogin::new().await;
    mount_push_sync(&login.server, stalled()).await;
    let deadline = deadline_in(8);

    assert!(!login.push_sync(Some(SYNCED), deadline).await);

    assert!(Instant::now() <= deadline + Duration::from_millis(500));
    timeout(
        Duration::from_millis(100),
        store_lease(&login.account.store_id),
    )
    .await
    .expect("nothing holds the store once the sync returned");
}

#[tokio::test]
async fn a_core_without_the_pushed_login_syncs_it_on_the_client_it_lends() {
    let login = SavedLogin::new().await;
    mount_push_sync(&login.server, synced_push()).await;
    let core = login.core();
    core.update_app_active(false).await;

    assert!(login.push_sync(Some(SYNCED), deadline_in(20)).await);
}

#[tokio::test]
async fn a_starting_core_ends_a_cold_push_sync_and_finds_the_store_free() {
    let login = SavedLogin::new().await;
    let store_id = &login.account.store_id;
    mount_push_sync(&login.server, stalled()).await;
    let sync = login.spawn_push_sync();
    store_taken(store_id).await;

    let _core = login.core();

    timeout(STOP_WAIT + Duration::from_secs(1), store_lease(store_id))
        .await
        .expect("the push sync gives the store up within its stop wait");
    assert!(!sync.await.unwrap(), "an ended sync does not count");
}

#[tokio::test]
async fn a_push_arriving_during_a_cold_push_sync_ends_it() {
    let login = SavedLogin::new().await;
    mount_push_sync(&login.server, stalled()).await;
    let sync = login.spawn_push_sync();
    store_taken(&login.account.store_id).await;

    let host = timeout(
        STOP_WAIT + Duration::from_secs(1),
        cold_host(&login.store_dir, ALICE, "A"),
    )
    .await
    .expect("the push gets its turn without waiting out the sync");
    assert!(matches!(host.as_deref(), Some(PushHost::Own(_))));
    drop(host);
    assert!(!sync.await.unwrap());
}

#[tokio::test]
async fn a_cold_push_sync_saves_the_tokens_it_refreshes() {
    let server = versioned_server().await;
    let store = ColdStore::new(&oauth_session(&server)).await;
    mount_oauth_refresh(&server, 1, Duration::ZERO).await;
    let expired = json!({"errcode": "M_UNKNOWN_TOKEN", "error": "expired"});
    Mock::given(method("POST"))
        .and(path(SLIDING_SYNC_PATH))
        .and(header("authorization", "Bearer prev-access-token"))
        .respond_with(ResponseTemplate::new(401).set_body_json(expired))
        .with_priority(1)
        .mount(server.server())
        .await;
    mount_push_sync(&server, synced_push()).await;

    let deadline = deadline_in(20);
    assert!(
        push_sync(
            &store.dir,
            &OAUTH_USER,
            &OAUTH_DEVICE,
            Some(SYNCED),
            deadline
        )
        .await
    );
    assert_eq!(saved_refresh_token(&store.dir).await, "new-refresh");
}

#[tokio::test]
async fn an_expired_push_sync_connection_is_reset_so_later_pushes_still_sync() {
    let login = SavedLogin::new().await;
    mount_push_sync(&login.server, synced_push()).await;
    assert!(login.push_sync(Some(SYNCED), deadline_in(20)).await);

    // The server forgets the connection whose position the first sync saved.
    let unknown = json!({"errcode": "M_UNKNOWN_POS", "error": "unknown position"});
    Mock::given(method("POST"))
        .and(path(SLIDING_SYNC_PATH))
        .and(body_partial_json(json!({"conn_id": "push-sync"})))
        .and(query_param("pos", "1"))
        .respond_with(ResponseTemplate::new(400).set_body_json(unknown))
        .with_priority(1)
        .mount(login.server.server())
        .await;
    let later = message("$later", "@bob:example.org", 2, text("later"));
    Mock::given(method("POST"))
        .and(path(SLIDING_SYNC_PATH))
        .and(body_partial_json(json!({"conn_id": "push-sync"})))
        .and(query_param_is_missing("pos"))
        .respond_with(synced_room(&[later]))
        .with_priority(1)
        .mount(login.server.server())
        .await;

    assert!(
        login.push_sync(Some("$later"), deadline_in(20)).await,
        "the sync starts a new connection"
    );
    assert!(app_finds(&login.account, event_id!("$later")).await);
}

#[tokio::test]
async fn a_job_waiting_for_the_lent_client_ends_its_push_sync() {
    let login = SavedLogin::new().await;
    let account_id = &login.account.account_id;
    mount_push_sync(&login.server, stalled()).await;
    let core = login.core();
    core.update_app_active(false).await;
    let sync = login.spawn_push_sync();
    timeout(Duration::from_secs(5), async {
        while !core.clients.is_lent(account_id) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the push sync borrows the core's client");

    timeout(
        STOP_WAIT + Duration::from_secs(1),
        core.clients.wait_until_returned(account_id),
    )
    .await
    .expect("the push sync hands the client back within its stop wait");
    assert!(!sync.await.unwrap());
}
