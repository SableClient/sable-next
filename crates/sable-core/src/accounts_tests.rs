use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::pin::pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

use futures_util::poll;
use matrix_sdk::authentication::matrix::MatrixSession;
use matrix_sdk::test_utils::mocks::MatrixMockServer;
use matrix_sdk::{Client, Room, SessionChange, SqliteCryptoStore};
use matrix_sdk_base::crypto::store::CryptoStore as _;
use matrix_sdk_test::event_factory::EventFactory;
use matrix_sdk_ui::sync_service::{State, SyncService};
use parking_lot::Mutex;
use rstest::rstest;
use ruma::api::client::discovery::get_authorization_server_metadata::v1::{
    AccountManagementAction, AuthorizationServerMetadata,
};
use ruma::api::error::UnknownTokenErrorData;
use ruma::events::room::message::RoomMessageEventContent;
use ruma::{device_id, event_id, room_id, user_id};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::sync::Notify;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::time::timeout;
use url::Url;
use wiremock::matchers::{body_json, path_regex};
use wiremock::{Mock, Request, ResponseTemplate};

use crate::api::account::DataParams;
use crate::api::encryption::DeleteDeviceParams;
use crate::api::search::SearchOrder;
use crate::api::session::{RemoveAccountParams, SwitchAccountParams};
use crate::credentials::LoginTokens;
use crate::protocol::{CoreEvent, RpcCode, RpcError, SyncStatus};
use crate::session::{
    self, AccountRegistry, AccountState, Credentials, PersistedAccount, PersistedSession, Session,
    account_store_id, current_session,
};
use crate::store::{MemorySessionStore, SessionStore, StoreError};
use crate::test_support::{
    TestWriter, get_match, plant_tokens_sealed_with_another_key, post, post_match, put_match,
    set_session, wait_until_retired,
};
use crate::timelines::CachedTimeline;
use crate::{Core, SignedIn};

const PATIENCE: Duration = Duration::from_secs(5);

struct DelayedSecondSave {
    attempts: AtomicUsize,
    bytes: Mutex<Option<Vec<u8>>>,
    started: Arc<Notify>,
    release: Arc<Notify>,
}

#[async_trait::async_trait]
impl SessionStore for DelayedSecondSave {
    async fn load(&self) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.bytes.lock().clone())
    }

    async fn save(&self, bytes: Vec<u8>) -> Result<(), StoreError> {
        if self.attempts.fetch_add(1, Ordering::SeqCst) == 1 {
            self.started.notify_one();
            self.release.notified().await;
        }
        *self.bytes.lock() = Some(bytes);
        Ok(())
    }

    async fn clear(&self) -> Result<(), StoreError> {
        Ok(())
    }
}

async fn start_test_session(
    core: &Arc<Core>,
    client: Client,
    homeserver: String,
    account_id: &'static str,
) -> Result<(), RpcError> {
    core.supervise("test session start", move |core, supervised| {
        Box::pin(async move {
            let generation = core.lifecycle.claim(&supervised);
            Box::pin(core.start_session(
                client,
                homeserver,
                account_id.to_owned(),
                &generation,
                &supervised,
            ))
            .await
            .map(drop)
        })
    })
    .await?
}

/// Publishes the session of the account "first".
async fn set_first_session(core: &Core, server: &MatrixMockServer, client: Client) {
    set_session(
        core,
        Some(Session {
            account_id: "first".to_owned(),
            sync_service: Arc::new(SyncService::builder(client.clone()).build().await.unwrap()),
            client,
            homeserver: server.server().uri(),
            state: Arc::default(),
        }),
    );
}

fn saved_session(server: &MatrixMockServer, client: &Client) -> PersistedSession {
    current_session(client, server.server().uri()).unwrap()
}

fn usable_account(account_id: &str, store_id: &str, session: PersistedSession) -> PersistedAccount {
    PersistedAccount {
        account_id: account_id.to_owned(),
        store_id: store_id.to_owned(),
        session,
        state: AccountState::Usable,
    }
}

fn registry_of(
    active: Option<&str>,
    accounts: impl IntoIterator<Item = PersistedAccount>,
) -> AccountRegistry {
    let mut registry = AccountRegistry::empty();
    registry.active_account_id = active.map(ToOwned::to_owned);
    registry.accounts.extend(accounts);
    registry
}

/// Makes the account of `client` the only one of the core, as "first".
async fn register_first(
    core: &Core,
    server: &MatrixMockServer,
    client: &Client,
    active: Option<&str>,
) {
    let first = usable_account("first", &core.store_id, saved_session(server, client));
    *core.accounts.lock().await = Some(registry_of(active, [first]));
}

async fn save_registry(core: &Core, registry: AccountRegistry) {
    core.write_registry(&registry).await.unwrap();
    *core.accounts.lock().await = Some(registry);
}

async fn listed(core: &Core) -> Vec<String> {
    let accounts = core.list_accounts().await.unwrap();
    accounts
        .into_iter()
        .map(|account| account.account_id)
        .collect()
}

/// Whether a registered account can start a session. `None` when it is not registered.
async fn usable(core: &Core, account_id: &str) -> Option<bool> {
    let registry = core.accounts().await.unwrap();
    registry
        .accounts
        .iter()
        .find(|account| account.account_id == account_id)
        .map(|account| account.state.usable())
}

async fn until_unusable(core: &Core, account_id: &str) {
    timeout(PATIENCE, async {
        while usable(core, account_id).await != Some(false) {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

async fn remove(core: &Arc<Core>, account_id: &str) -> Result<(), RpcError> {
    let account_id = account_id.to_owned();
    core.remove_inactive_account(RemoveAccountParams { account_id })
        .await
}

/// Creates the local store of the account, as its sign-in does.
async fn create_store(account: &PersistedAccount) {
    let client = session::restore_client(&account.store_id, &account.session, true)
        .await
        .unwrap();
    session::restore_credentials(&client, &account.session)
        .await
        .unwrap();
}

fn password_session(
    server: &MatrixMockServer,
    access_token: &str,
    refresh_token: Option<&str>,
) -> PersistedSession {
    let session = json!({
        "user_id": "@alice:example.org", "device_id": "DEVICE",
        "access_token": access_token, "refresh_token": refresh_token,
    });
    PersistedSession {
        oauth_issuer: None,
        oauth_redirect_uri: None,
        resolved_homeserver: None,
        homeserver: server.server().uri(),
        credentials: Credentials::Password(serde_json::from_value(session).unwrap()),
    }
}

/// A core on disk that has no account yet, and an active one to save in it.
fn core_and_account(session: PersistedSession) -> (TempDir, Arc<Core>, AccountRegistry) {
    let base = tempfile::tempdir().unwrap();
    let base_id = base.path().join("sable").to_str().unwrap().to_owned();
    let (core, _events) = Core::new(base_id.clone(), Box::new(MemorySessionStore::default()));
    let mut registry = AccountRegistry::empty();
    let (account_id, store_id) = registry.allocate_account(&base_id);
    registry.active_account_id = Some(account_id.clone());
    registry.upsert(usable_account(&account_id, &store_id, session));
    (base, core, registry)
}

async fn requests(server: &MatrixMockServer) -> Vec<Request> {
    server.server().received_requests().await.unwrap()
}

async fn save_bytes(core: &Core, registry: &AccountRegistry) {
    let bytes = serde_json::to_vec(registry).unwrap();
    core.sessions.save(bytes).await.unwrap();
}

async fn core_with_room() -> (TempDir, MatrixMockServer, Arc<Core>, Room) {
    let server = MatrixMockServer::new().await;
    server
        .mock_versions()
        .with_feature("org.matrix.msc4140", true)
        .ok()
        .mount()
        .await;
    server
        .mock_get_homeserver_capabilities()
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "capabilities": {
                "org.matrix.msc4140.delayed_events": {"max_delay_ms": 86_400_000, "max_scheduled": 10}
            }
        })))
        .mount()
        .await;
    let client = server.client_builder().no_server_versions().build().await;
    let room = server
        .sync_joined_room(&client, room_id!("!regression:example.org"))
        .await;
    let base = tempfile::tempdir().unwrap();
    let (core, _events) = Core::new(
        base.path().to_str().unwrap(),
        Box::new(MemorySessionStore::default()),
    );
    set_first_session(&core, &server, client).await;
    (base, server, core, room)
}

/// The metadata of a provider that has these account management fields.
fn provider(account_management: &Value) -> AuthorizationServerMetadata {
    let mut metadata = json!({
        "issuer": "https://id.example.org/",
        "authorization_endpoint": "https://id.example.org/authorize",
        "token_endpoint": "https://id.example.org/token",
        "revocation_endpoint": "https://id.example.org/revoke",
        "response_types_supported": ["code"],
        "response_modes_supported": ["query", "fragment"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
    });
    let fields = account_management.as_object().unwrap().clone();
    metadata.as_object_mut().unwrap().extend(fields);
    serde_json::from_value(metadata).unwrap()
}

#[rstest]
#[case::no_action(json!([]))]
#[case::another_action(json!(["org.matrix.profile"]))]
fn oauth_account_deactivation_uses_the_provider_portal_without_a_direct_action(
    #[case] actions: Value,
) {
    let metadata = provider(&json!({
        "account_management_uri": "https://id.example.org/account?lang=en#profile",
        "account_management_actions_supported": actions,
    }));
    assert_eq!(
        super::oauth_account_deactivate_url(&metadata).unwrap(),
        "https://id.example.org/account?lang=en#profile"
    );
}

#[test]
fn oauth_account_deactivation_prefers_the_advertised_direct_action() {
    let action = AccountManagementAction::AccountDeactivate;
    let metadata = provider(&json!({
        "account_management_uri": "https://id.example.org/account",
        "account_management_actions_supported": [action.as_str()],
    }));
    let url = Url::parse(&super::oauth_account_deactivate_url(&metadata).unwrap()).unwrap();
    assert!(
        url.query_pairs()
            .any(|(key, value)| key == "action" && value == action.as_str())
    );
}

#[test]
fn oauth_account_deactivation_requires_a_provider_portal() {
    let refused = super::oauth_account_deactivate_url(&provider(&json!({})));
    assert!(matches!(refused.unwrap_err().code, RpcCode::Unsupported));
}

#[test]
fn oauth_device_deletion_uses_supported_actions_or_the_management_page() {
    let device = device_id!("DEVICE");
    let page = "https://id.example.org/account";
    let metadata = provider(&json!({ "account_management_uri": page }));
    assert_eq!(
        super::oauth_device_delete_url(&metadata, device).unwrap(),
        page
    );
    for action in ["org.matrix.device_delete", "org.matrix.session_end"] {
        let metadata = provider(&json!({
            "account_management_uri": page,
            "account_management_actions_supported": [action],
        }));
        let url = super::oauth_device_delete_url(&metadata, device).unwrap();
        let url = Url::parse(&url).unwrap();
        for expected in [("action", action), ("device_id", "DEVICE")] {
            assert!(
                url.query_pairs()
                    .any(|(key, value)| (&*key, &*value) == expected)
            );
        }
    }
    let metadata = provider(&json!({
        "account_management_actions_supported": ["org.matrix.session_end"],
    }));
    let refused = super::oauth_device_delete_url(&metadata, device);
    assert!(matches!(refused.unwrap_err().code, RpcCode::Unsupported));
}

async fn delete_other_device(session: &SignedIn) -> Result<Option<String>, RpcError> {
    let params = DeleteDeviceParams {
        device_id: "OTHER".into(),
        password: None,
    };
    session.delete_device(params).await
}

#[tokio::test]
async fn legacy_sessions_use_server_device_management() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    assert!(room.client().oauth().full_session().is_none());
    server
        .oauth()
        .mock_server_metadata()
        .ok_https()
        .expect(1)
        .mount()
        .await;
    server.mock_devices().ok().mount().await;

    let base = server.server().uri().replace("http://", "https://");
    assert_eq!(
        delete_other_device(&session).await.unwrap().unwrap(),
        format!("{base}/account?action=org.matrix.session_end&device_id=OTHER")
    );
}

#[tokio::test]
async fn servers_without_oauth_keep_legacy_device_deletion() {
    let (_store, server, core, _room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server
        .oauth()
        .mock_server_metadata()
        .error_unrecognized()
        .expect(1)
        .mount()
        .await;
    server.mock_devices().ok().mount().await;
    post(&server, "/_matrix/client/v3/delete_devices")
        .and(body_json(json!({"devices": ["OTHER"]})))
        .once()
        .json(json!({}))
        .await;

    assert_eq!(delete_other_device(&session).await.unwrap(), None);
}

#[tokio::test]
async fn invalid_metadata_does_not_use_legacy_device_deletion() {
    let (_store, server, core, _room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server
        .oauth()
        .mock_server_metadata()
        .ok_json(json!({"issuer": "https://id.example.org"}))
        .expect(1)
        .mount()
        .await;

    delete_other_device(&session).await.unwrap_err();
    let requests = requests(&server).await;
    assert!(
        requests
            .iter()
            .all(|request| !request.url.path().ends_with("/delete_devices"))
    );
}

#[tokio::test]
async fn overlapping_failed_attempts_leave_committed_generation_unchanged() {
    let (core, _events) = Core::new("attempts", Box::new(MemorySessionStore::default()));
    let (first, second) = core
        .supervise("test claims", |core, supervised| {
            Box::pin(async move {
                let first = core.lifecycle.claim(&supervised);
                let second = core.lifecycle.claim(&supervised);
                assert!(!first.is_newest(&core.lifecycle));
                assert!(second.is_newest(&core.lifecycle));
                (first.value(), second.value())
            })
        })
        .await
        .unwrap();
    assert_eq!((first, second), (2, 3));
    assert_eq!(core.lifecycle.current(), 1);
}

#[tokio::test]
async fn unknown_token_during_failed_preparation_still_ends_the_active_session() {
    let (_store, server, core, room) = core_with_room().await;
    register_first(&core, &server, &room.client(), Some("first")).await;
    let pending = core.hold_supervisor().await;
    let mut rejected = UnknownTokenErrorData::new();
    rejected.soft_logout = true;
    assert!(core.handle_session_change(&SessionChange::UnknownToken(rejected), 1));
    tokio::task::yield_now().await;
    assert!(core.session.snapshot().is_some());
    drop(pending);
    until_unusable(&core, "first").await;
    assert!(core.session.snapshot().is_none());
}

#[rstest]
#[tokio::test]
async fn rejected_devices_discard_credentials_but_keep_their_stores(
    #[values(false, true)] hard: bool,
) {
    let server = MatrixMockServer::new().await;
    let directory = tempfile::tempdir().unwrap();
    let base = directory.path().join("sable");
    let base = base.to_str().unwrap();
    let store_id = account_store_id(base, "a1");
    let store = Path::new(&store_id);
    let client = server
        .client_builder()
        .on_builder(|builder| {
            builder.sqlite_store_with_cache_path(store.join("store"), store.join("cache"), None)
        })
        .build()
        .await;
    client
        .encryption()
        .wait_for_e2ee_initialization_tasks()
        .await;
    let saved = saved_session(&server, &client);
    let (core, _events) = Core::new(base, Box::new(MemorySessionStore::default()));
    let account = usable_account("a1", &store_id, saved.clone());
    *core.accounts.lock().await = Some(registry_of(Some("a1"), [account]));
    core.clients.insert("a1", client.clone());
    let database = store.join("store/matrix-sdk-crypto.sqlite3");
    assert!(database.exists());
    core.needs_reauth(Some("a1"), hard).await.unwrap();
    assert!(database.exists());
    let bytes = core.sessions.load().await.unwrap().unwrap();
    let (registry, _) = AccountRegistry::from_bytes(&bytes, base).unwrap();
    let account = &registry.accounts[0];
    assert!(!account.state.usable());
    assert_eq!(account.state.device_gone(), hard);
    let (kept, saved) = (&account.session.credentials, &saved.credentials);
    assert_eq!(kept.user_id(), saved.user_id());
    assert_eq!(kept.device_id(), saved.device_id());
    if hard {
        assert_eq!(kept.tokens().access_token, "");
        assert!(kept.tokens().refresh_token.is_none());
    } else {
        assert_eq!(kept.tokens(), saved.tokens());
    }
}

#[tokio::test]
async fn a_hard_token_rejection_keeps_the_account() {
    let (_store, server, core, room) = core_with_room().await;
    register_first(&core, &server, &room.client(), Some("first")).await;
    let rejected = UnknownTokenErrorData::new();
    assert!(core.handle_session_change(&SessionChange::UnknownToken(rejected), 1));
    until_unusable(&core, "first").await;
    let accounts = core.accounts().await.unwrap().accounts;
    assert_eq!(accounts.len(), 1);
    assert_eq!(accounts[0].account_id, "first");
    assert!(accounts[0].state.device_gone());
}

#[tokio::test]
async fn ending_a_session_never_waits_for_code_still_using_it() {
    let (_store, _server, core, _room) = core_with_room().await;
    let in_use = core.session.snapshot();
    let ended = timeout(PATIENCE, core.end_session())
        .await
        .expect("a session ends while a reader still holds it");
    assert!(ended.is_some());
    assert!(core.signed_in().is_err());
    drop(in_use);
}

#[tokio::test]
async fn a_session_ending_while_a_room_opens_does_not_deadlock() {
    let (_store, _server, core, _room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    let opening = session.state().subscriptions.rooms.lock().await;
    let mut ending = pin!(core.end_session());
    assert!(poll!(ending.as_mut()).is_pending());

    core.signed_in()
        .expect("opening a room must be able to read the session");
    drop(opening);
    assert!(ending.await.is_some());
}

#[tokio::test]
async fn becoming_active_starts_an_idle_sync_service_and_hiding_stops_it() {
    let (_store, _server, core, _room) = core_with_room().await;
    let sync_service = core.signed_in().unwrap().sync_service();
    assert!(matches!(sync_service.state().get(), State::Idle));

    core.update_app_active(true).await;
    assert!(!matches!(sync_service.state().get(), State::Idle));
    assert!(!core.activity.sync_suspended());

    core.update_app_active(false).await;
    assert!(matches!(sync_service.state().get(), State::Idle));
    assert!(core.activity.sync_suspended());
}

#[tokio::test]
async fn removing_an_inactive_account_signs_its_device_out() {
    let (_store, server, core, room) = core_with_room().await;
    post(&server, "/_matrix/client/v3/logout")
        .once()
        .json(json!({}))
        .await;
    let store_id = account_store_id(&core.store_id, "second");
    std::fs::create_dir_all(&store_id).unwrap();
    // Its own device: a twin of the active one is left signed in.
    let session = with_credential(
        &saved_session(&server, &room.client()),
        "device_id",
        "SECOND",
    );
    let account = usable_account("second", &store_id, session);
    core.save_login_tokens(&account).await.unwrap();
    *core.accounts.lock().await = Some(registry_of(None, [account]));

    remove(&core, "second").await.unwrap();

    server.server().verify().await;
}

struct FailingSaves {
    failing: Arc<AtomicBool>,
    inner: MemorySessionStore,
}

#[async_trait::async_trait]
impl SessionStore for FailingSaves {
    async fn load(&self) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.load().await
    }

    async fn save(&self, bytes: Vec<u8>) -> Result<(), StoreError> {
        if self.failing.load(Ordering::SeqCst) {
            return Err(StoreError::Invalid("saving is refused"));
        }
        self.inner.save(bytes).await
    }

    async fn clear(&self) -> Result<(), StoreError> {
        self.inner.clear().await
    }
}

#[tokio::test]
async fn refreshed_tokens_that_failed_to_save_are_saved_again() {
    let (store, server, _core, room) = core_with_room().await;
    let failing = Arc::new(AtomicBool::new(true));
    let (core, _events) = Core::new(
        store.path().to_str().unwrap(),
        Box::new(FailingSaves {
            failing: failing.clone(),
            inner: MemorySessionStore::default(),
        }),
    );
    let client = room.client();
    set_first_session(&core, &server, client.clone()).await;
    register_first(&core, &server, &client, None).await;
    core.clients.set_writer("first", 1);

    core.persist_refreshed(&client, &server.server().uri(), "first", 1)
        .await
        .unwrap_err();
    assert!(core.unsaved_tokens.lock().contains("first"));

    failing.store(false, Ordering::SeqCst);
    core.signed_in().unwrap().retry_unsaved_tokens().await;
    assert!(core.unsaved_tokens.lock().is_empty());
}

#[tokio::test]
async fn tokens_refreshed_by_a_superseded_writer_are_not_forgotten() {
    let (_store, server, core, room) = core_with_room().await;
    core.clients.set_writer("first", 2);

    core.persist_refreshed(&room.client(), &server.server().uri(), "first", 1)
        .await
        .unwrap();

    assert!(core.unsaved_tokens.lock().contains("first"));
}

#[tokio::test]
async fn resuming_without_a_network_waits_for_one_to_start_sync() {
    let (_store, _server, core, _room) = core_with_room().await;
    let sync_service = core.signed_in().unwrap().sync_service();
    core.update_network_conditions(false, true).await;

    core.update_app_active(true).await;
    assert!(matches!(sync_service.state().get(), State::Idle));

    core.update_network_conditions(true, true).await;
    assert!(!matches!(sync_service.state().get(), State::Idle));
}

#[tokio::test]
async fn a_network_coming_back_in_the_background_does_not_start_sync() {
    let (_store, _server, core, _room) = core_with_room().await;
    let sync_service = core.signed_in().unwrap().sync_service();
    core.update_app_active(false).await;
    core.update_network_conditions(false, true).await;

    core.update_network_conditions(true, true).await;
    assert!(matches!(sync_service.state().get(), State::Idle));
}

#[tokio::test]
async fn foregrounding_without_a_session_clears_the_previous_pause() {
    let (_store, _server, core, _room) = core_with_room().await;
    core.update_app_active(false).await;
    assert!(core.sync_paused());
    core.end_session().await;

    core.update_app_active(true).await;

    assert!(!core.sync_paused());
}

/// Lets the server answer each sync after `delay`.
async fn serve_slow_syncs(server: &MatrixMockServer) {
    server
        .mock_sliding_sync()
        .with_delay(Duration::from_secs(1))
        .ok_json(json!({ "pos": "p", "lists": {}, "rooms": {} }))
        .mount()
        .await;
}

#[tokio::test]
async fn unlocking_an_account_keeps_a_background_sync_paused() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server
        .mock_who_am_i()
        .ok_with_user_id(room.own_user_id())
        .mount()
        .await;
    serve_slow_syncs(&server).await;
    session.lock_account();
    core.update_app_active(false).await;

    timeout(Duration::from_secs(35), async {
        while core.activity.account_locked() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    core.supervise("test settle", |_, _| Box::pin(async {}))
        .await
        .unwrap();
    assert!(matches!(session.sync_service().state().get(), State::Idle));
}

#[tokio::test]
async fn an_ignore_change_restarts_an_idle_foreground_sync() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    let sync = session.sync_service();
    serve_slow_syncs(&server).await;
    session.watch_ignored_history(&sync);

    let ignored = [user_id!("@ignored:example.org").to_owned()];
    server
        .mock_sync()
        .ok_and_run(&room.client(), |response| {
            response.add_global_account_data(EventFactory::new().ignored_user_list(ignored));
        })
        .await;

    timeout(Duration::from_secs(2), async {
        while !matches!(sync.state().get(), State::Running) {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn queued_sync_recovery_cannot_undo_a_background_pause() {
    let (_store, _server, core, _room) = core_with_room().await;
    let sync = core.signed_in().unwrap().sync_service();
    sync.start().await;
    let serial = core.hold_supervisor().await;
    core.set_app_active(false);
    let mut pause = pin!(core.apply_app_activity(false));
    assert!(poll!(&mut pause).is_pending());
    let mut recovery = pin!(core.resume_sync(&sync));
    assert!(poll!(&mut recovery).is_pending());
    drop(serial);

    tokio::join!(pause, recovery);

    assert!(matches!(sync.state().get(), State::Idle));
}

#[tokio::test]
async fn a_stale_pause_cannot_stop_a_new_background_interval() {
    let (_store, _server, core, _room) = core_with_room().await;
    core.update_app_active(true).await;
    let sync = core.signed_in().unwrap().sync_service();

    let serial = core.hold_supervisor().await;
    let old_revision = core.set_app_active(false);
    let old_core = core.clone();
    let old_pause = tokio::spawn(async move {
        old_core
            .apply_app_activity_if_current(false, old_revision)
            .await;
    });
    core.set_app_active(true);
    let revision = core.set_app_active(false);
    drop(serial);
    old_pause.await.unwrap();

    assert!(!core.activity.sync_suspended());
    assert!(!matches!(sync.state().get(), State::Idle));
    core.apply_app_activity_if_current(false, revision).await;
    assert!(core.activity.sync_suspended());
    assert!(!matches!(sync.state().get(), State::Running));
}

#[tokio::test]
async fn a_sync_that_never_answers_is_restarted() {
    let (_store, server, core, _room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server
        .mock_sliding_sync()
        .with_delay(Duration::from_secs(60))
        .ok_json(json!({ "pos": "0", "lists": {}, "rooms": {}, "extensions": {} }))
        .mount()
        .await;
    let sync_service = session.sync_service();
    sync_service.start().await;
    let mut states = sync_service.state();

    session.watch_sync_stall(&sync_service, Duration::from_millis(200));

    // The subscriber merges the restart's brief `Idle` into `Running`.
    let restarted = timeout(PATIENCE, states.next())
        .await
        .expect("a stalled sync is restarted");
    assert!(matches!(restarted, Some(State::Running)));
}

#[tokio::test]
async fn a_manual_retry_starts_sync_on_a_network_reported_gone() {
    let (_store, _server, core, _room) = core_with_room().await;
    let sync_service = core.signed_in().unwrap().sync_service();
    core.update_network_conditions(false, true).await;
    core.update_app_active(true).await;
    let state = sync_service.state().get();
    assert!(matches!(state, State::Idle));
    assert!(matches!(core.shown_sync_status(state), SyncStatus::Offline));

    core.retry_sync(&sync_service).await;

    assert!(!matches!(sync_service.state().get(), State::Idle));
}

#[tokio::test]
async fn a_reachable_server_overrules_a_network_reported_gone() {
    let (_store, server, core, _room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server.mock_versions().ok().mount().await;
    let sync_service = session.sync_service();
    core.update_network_conditions(false, true).await;
    core.update_app_active(true).await;
    assert!(matches!(sync_service.state().get(), State::Idle));
    let mut states = sync_service.state();

    session.watch_sync_stall(&sync_service, Duration::from_millis(200));

    timeout(PATIENCE, states.next())
        .await
        .expect("sync starts once the server answers");
    assert!(core.activity.network_available());
}

#[tokio::test]
async fn a_shut_down_core_stops_its_session_and_refuses_calls() {
    let (_store, _server, core, _room) = core_with_room().await;

    core.shutdown().await;

    assert!(core.session.snapshot().is_none());
    assert!(core.clients.is_empty());
    let refused = core.call("session.restore", "{}").await;
    assert!(matches!(refused.unwrap_err().code, RpcCode::Unavailable));
}

#[tokio::test]
async fn switching_back_to_a_cached_client_rebuilds_one_set_of_handlers() {
    let (_store, server, core, room) = core_with_room().await;
    let client = room.client();
    register_first(&core, &server, &client, None).await;
    let mut handler_counts = Vec::new();
    for _ in 0..2 {
        let previous = core.end_session().await.unwrap();
        previous.sync_service.stop().await;
        start_test_session(&core, client.clone(), server.server().uri(), "first")
            .await
            .unwrap();
        let session = core.signed_in().unwrap();
        handler_counts.push(session.state().session_handlers.lock().len());
        assert_eq!(core.clients.len(), 1);
        assert_eq!(core.clients.writers(), 1);
    }
    assert!(handler_counts[0] > 0);
    assert_eq!(handler_counts[0], handler_counts[1]);
    let session = core.end_session().await.unwrap();
    session.sync_service.stop().await;
}

#[tokio::test]
async fn a_session_started_while_hidden_stays_suspended() {
    let (_store, server, core, room) = core_with_room().await;
    let client = room.client();
    register_first(&core, &server, &client, None).await;
    drop(core.end_session().await);
    core.set_app_active(false);

    start_test_session(&core, client, server.server().uri(), "first")
        .await
        .unwrap();

    let sync_service = core.signed_in().unwrap().sync_service();
    assert!(matches!(sync_service.state().get(), State::Idle));
    assert!(core.activity.sync_suspended());
}

async fn assert_search_index_restored(core: &Arc<Core>) {
    let session = core.signed_in().unwrap();
    let index = &session.state().search.index;
    timeout(PATIENCE, async {
        while index.lock().await.documents().await != 2 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    let filter = crate::search::IndexFilter::default();
    let found = index
        .lock()
        .await
        .search_pinned(
            "archaeology",
            &filter,
            HashSet::new(),
            SearchOrder::Rank,
            10,
            0,
        )
        .await;
    assert_eq!(found.len(), 2, "both restored documents should match");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_saved_session_restores_while_the_homeserver_is_down() {
    let server = MatrixMockServer::new().await;
    let (_base, core, mut registry) = core_and_account(password_session(&server, "token", None));
    let account = &mut registry.accounts[0];
    create_store(account).await;
    account.session.homeserver = "offline.invalid".to_owned();
    account.session.resolved_homeserver = Some(Url::parse("http://127.0.0.1:9").unwrap());
    save_bytes(&core, &registry).await;
    drop(server);

    let restored = core.restore().await.unwrap().unwrap();
    assert_eq!(restored.user_id.as_str(), "@alice:example.org");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cache_reset_keeps_the_login_keys_and_search_index_but_not_the_sync_position() {
    let server = MatrixMockServer::new().await;
    let (_base, core, registry) = core_and_account(password_session(&server, "token", None));
    let account = &registry.accounts[0];
    save_bytes(&core, &registry).await;
    create_store(account).await;
    // Seeded before the session opens its search index.
    crate::search::seed_account_index(&account.store_id, room_id!("!indexed:example.org"), 2).await;
    core.restore().await.unwrap();

    let client = core.signed_in().unwrap().client().clone();
    let identity = client.encryption().ed25519_key().await;
    assert!(identity.is_some());
    client
        .state_store()
        .set_custom_value(b"marker", b"cached".to_vec())
        .await
        .unwrap();
    let store = Path::new(&account.store_id).join("store");
    let pos = "sliding_sync_store::room-list::@alice:example.org::instance";
    let crypto = SqliteCryptoStore::open(&store, None).await.unwrap();
    crypto
        .set_custom_value(pos, br#"{"pos":"stale"}"#.to_vec())
        .await
        .unwrap();
    drop((crypto, client));

    core.reset_local_cache().await.unwrap();

    let client = core.signed_in().unwrap().client().clone();
    assert_search_index_restored(&core).await;
    let marker = client.state_store().get_custom_value(b"marker").await;
    assert!(marker.unwrap().is_none());
    assert_eq!(client.encryption().ed25519_key().await, identity);
    let crypto = SqliteCryptoStore::open(&store, None).await.unwrap();
    assert!(crypto.get_custom_value(pos).await.unwrap().is_none());

    let session = core.end_session().await.unwrap();
    session.sync_service.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn late_refresh_persists_after_teardown_and_reuses_live_client() {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().unlogged().build().await;
    let matrix: MatrixSession = serde_json::from_value(json!({
        "user_id": "@alice:example.org", "device_id": "DEVICE",
        "access_token": "old-access", "refresh_token": "old-refresh",
    }))
    .unwrap();
    client.restore_session(matrix).await.unwrap();
    let persistence_started = Arc::new(Notify::new());
    let release_persistence = Arc::new(Notify::new());
    let base = tempfile::tempdir().unwrap();
    let (core, _events) = Core::new(
        base.path().to_str().unwrap(),
        Box::new(DelayedSecondSave {
            attempts: AtomicUsize::new(0),
            bytes: Mutex::new(None),
            started: persistence_started.clone(),
            release: release_persistence.clone(),
        }),
    );
    let first = usable_account("first", "unused", saved_session(&server, &client));
    *core.accounts.lock().await = Some(registry_of(None, [first]));
    core.prepare_account_client(&client, &server.server().uri(), "first")
        .await
        .unwrap();
    set_first_session(&core, &server, client.clone()).await;

    let arrived = Arc::new(Notify::new());
    let (release, wait) = std::sync::mpsc::sync_channel(1);
    let wait = Mutex::new(wait);
    let received = arrived.clone();
    post(&server, "/_matrix/client/v3/refresh")
        .once()
        .with(move |_: &Request| {
            received.notify_one();
            wait.lock().recv_timeout(Duration::from_secs(10)).unwrap();
            ResponseTemplate::new(200).set_body_json(
                json!({"access_token": "new-access", "refresh_token": "new-refresh"}),
            )
        })
        .await;
    let refreshing_client = client.clone();
    let refresh =
        tokio::spawn(async move { refreshing_client.matrix_auth().refresh_access_token().await });
    timeout(PATIENCE, arrived.notified()).await.unwrap();
    core.lifecycle.set_current(2);
    let previous = core.end_session().await.unwrap();
    previous.sync_service.stop().await;
    let account = core.accounts().await.unwrap().accounts.remove(0);
    let resumed = core.open_saved_account(&account).await.unwrap();
    release.send(()).unwrap();
    timeout(PATIENCE, persistence_started.notified())
        .await
        .unwrap();
    assert!(!refresh.is_finished());
    release_persistence.notify_one();
    refresh.await.unwrap().unwrap();
    assert_eq!(
        resumed.session_tokens().unwrap().refresh_token.as_deref(),
        Some("new-refresh")
    );
    assert_eq!(
        saved_refresh_token(&core, &account).as_deref(),
        Some("new-refresh")
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_refresh_during_an_abandoned_restore_is_saved() {
    let server = MatrixMockServer::new().await;
    server.mock_versions().ok().mount().await;
    let session = password_session(&server, "old-access", Some("old-refresh"));
    let (_base, core, registry) = core_and_account(session);
    save_bytes(&core, &registry).await;
    create_store(&registry.accounts[0]).await;

    post_match(&server, "/refresh$")
        .json(json!({"access_token": "new-access", "refresh_token": "new-refresh"}))
        .await;
    let account = core.accounts().await.unwrap().accounts.remove(0);
    let client = core.open_saved_account(&account).await.unwrap();
    client.refresh_access_token().await.unwrap();

    assert_eq!(
        saved_refresh_token(&core, &account).as_deref(),
        Some("new-refresh")
    );
}

async fn logged_in_core() -> (TempDir, Arc<Core>, PersistedAccount) {
    let (_store, server, _, room) = core_with_room().await;
    let base = tempfile::tempdir().unwrap();
    let (core, _) = Core::new(
        base.path().to_str().unwrap(),
        Box::new(MemorySessionStore::default()),
    );
    *core.accounts.lock().await = Some(AccountRegistry::empty());
    let persisted = saved_session(&server, &room.client());
    core.persist("first", &core.store_id, &persisted, None)
        .await
        .unwrap();
    let account = core.accounts().await.unwrap().accounts.remove(0);
    (base, core, account)
}

fn has_login_file(base: &TempDir, account: &PersistedAccount) -> bool {
    let device_id = account.session.credentials.device_id();
    LoginTokens::new(base.path())
        .read(&account.account_id, &device_id)
        .is_ok_and(|tokens| tokens.is_ok())
}

async fn restorable_core() -> (
    MatrixMockServer,
    TempDir,
    Arc<Core>,
    PersistedAccount,
    UnboundedReceiver<CoreEvent>,
) {
    let (_store, server, _, room) = core_with_room().await;
    let base = tempfile::tempdir().unwrap();
    let (core, events) = Core::new(
        base.path().join("data").to_str().unwrap(),
        Box::new(MemorySessionStore::default()),
    );
    let store_id = account_store_id(&core.store_id, "first");
    let account = usable_account("first", &store_id, saved_session(&server, &room.client()));
    create_store(&account).await;
    core.save_login_tokens(&account).await.unwrap();
    core.write_registry(&registry_of(Some("first"), [account.clone()]))
        .await
        .unwrap();
    (server, base, core, account, events)
}

#[tokio::test]
async fn tokens_sealed_with_another_key_ask_to_sign_in_again_once() {
    let (_server, _base, core, account, mut events) = restorable_core().await;
    plant_tokens_sealed_with_another_key(
        Path::new(&core.store_id),
        &account.account_id,
        &account.session.credentials.device_id(),
        &account.session.credentials.tokens(),
    );
    let logs = TestWriter::default();
    let capture = tracing::subscriber::set_default(
        tracing_subscriber::fmt()
            .with_ansi(false)
            .with_env_filter("sable_core=warn")
            .with_writer({
                let logs = logs.clone();
                move || logs.clone()
            })
            .finish(),
    );

    assert!(core.restore().await.unwrap().is_none());
    assert!(core.restore().await.unwrap().is_none());
    core.switch_account(SwitchAccountParams {
        account_id: account.account_id.clone(),
    })
    .await
    .unwrap_err();

    drop(capture);
    let kept = core.accounts().await.unwrap().accounts.remove(0);
    assert!(!kept.state.usable());
    assert!(!kept.state.device_gone());
    assert_eq!(kept.store_id, account.store_id);
    assert!(Path::new(&account.store_id).exists());
    let lines: Vec<_> = String::from_utf8_lossy(&logs.0.lock())
        .lines()
        .map(ToOwned::to_owned)
        .collect();
    assert!(
        lines.iter().all(|line| !line.contains("ERROR")),
        "{lines:?}"
    );
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("sealed_with_another_key"), "{lines:?}");
    while let Ok(event) = events.try_recv() {
        assert!(!matches!(event, CoreEvent::Failure { .. }), "{event:?}");
    }
    core.shutdown().await;
}

#[tokio::test]
async fn a_missing_login_token_file_asks_to_sign_in_again_on_the_same_device() {
    let (_server, _base, core, account, _events) = restorable_core().await;
    core.accounts().await.unwrap();
    LoginTokens::new(Path::new(&core.store_id)).forget(&account.account_id);

    assert!(core.restore().await.unwrap().is_none());
    let kept = core.accounts().await.unwrap().accounts.remove(0);
    assert!(!kept.state.usable());
    assert!(!kept.state.device_gone());
    assert!(Path::new(&account.store_id).exists());
    assert!(core.restore().await.unwrap().is_none());
    core.shutdown().await;
}

fn token_file(core: &Core, account_id: &str) -> PathBuf {
    let prefix = format!("{account_id}.");
    std::fs::read_dir(Path::new(&core.store_id).join("login-tokens"))
        .unwrap()
        .map(Result::unwrap)
        .find(|entry| entry.file_name().to_str().unwrap().starts_with(&prefix))
        .unwrap()
        .path()
}

#[tokio::test]
async fn unreadable_login_tokens_never_fall_back_to_stale_embedded_tokens() {
    let (_server, _base, core, account, _events) = restorable_core().await;
    let mut registry = core.accounts().await.unwrap();
    let before = core.sessions.load().await.unwrap().unwrap();
    let path = token_file(&core, "first");
    std::fs::write(&path, b"unreadable tokens").unwrap();

    assert!(!core.load_login_tokens(&mut registry).await.unwrap());
    core.restore().await.unwrap_err();
    assert_eq!(core.sessions.load().await.unwrap().unwrap(), before);
    assert_eq!(std::fs::read(&path).unwrap(), b"unreadable tokens");
    assert!(core.accounts().await.unwrap().accounts[0].state.usable());

    core.save_login_tokens(&account).await.unwrap();
    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    core.shutdown().await;
}

#[tokio::test]
async fn restoring_an_account_retires_a_stale_sign_in_of_the_same_user() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let store_id = account_store_id(&core.store_id, "stale");
    let stale = usable_account("stale", &store_id, first.session.clone());
    std::fs::create_dir_all(Path::new(&store_id).join("store")).unwrap();
    let mut registry = core.accounts().await.unwrap();
    registry.accounts.insert(0, stale);
    save_registry(&core, registry).await;

    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    wait_until_retired(&core, "stale").await;

    assert_eq!(listed(&core).await, ["first"]);
    assert!(!Path::new(&store_id).exists());
    core.shutdown().await;
}

#[tokio::test]
async fn restoring_a_stale_active_sign_in_starts_the_newer_one_instead() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let store_id = account_store_id(&core.store_id, "newer");
    let newer = usable_account("newer", &store_id, first.session.clone());
    create_store(&newer).await;
    let mut registry = core.accounts().await.unwrap();
    core.save_login_tokens(&newer).await.unwrap();
    registry.upsert(newer);
    save_registry(&core, registry).await;

    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "newer");
    wait_until_retired(&core, "first").await;

    assert_eq!(listed(&core).await, ["newer"]);
    assert!(!Path::new(&first.store_id).exists());
    assert!(Path::new(&store_id).exists());
    core.shutdown().await;
}

fn with_credential(session: &PersistedSession, field: &str, value: &str) -> PersistedSession {
    let mut session = serde_json::to_value(session).unwrap();
    session["credentials"][field] = value.into();
    serde_json::from_value(session).unwrap()
}

/// Another sign-in of `first`'s user, on its own device and store.
fn other_sign_in(core: &Core, first: &PersistedAccount, account_id: &str) -> PersistedAccount {
    let session = with_credential(&first.session, "device_id", &format!("{account_id}-device"));
    let session = with_credential(&session, "access_token", &format!("{account_id}-token"));
    let store_id = account_store_id(&core.store_id, account_id);
    std::fs::create_dir_all(Path::new(&store_id).join("store")).unwrap();
    usable_account(account_id, &store_id, session)
}

#[tokio::test]
async fn a_stale_sign_in_stays_until_a_started_session_retires_it() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let stale = other_sign_in(&core, &first, "stale");
    let mut registry = core.accounts().await.unwrap();
    registry.accounts.insert(0, stale.clone());
    registry.active_account_id = None;
    save_registry(&core, registry).await;

    assert!(core.restore().await.unwrap().is_none());

    assert!(usable(&core, "stale").await.is_some());
    assert!(Path::new(&stale.store_id).exists());

    let mut registry = core.accounts().await.unwrap();
    registry.active_account_id = Some("first".to_owned());
    *core.accounts.lock().await = Some(registry);
    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    wait_until_retired(&core, "stale").await;

    assert_eq!(listed(&core).await, ["first"]);
    assert!(!Path::new(&stale.store_id).exists());
    core.shutdown().await;
}

#[tokio::test]
async fn a_stale_sign_in_whose_room_keys_cannot_be_carried_stays_registered() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let stale = other_sign_in(&core, &first, "stale");
    let store = Path::new(&stale.store_id);
    let database = store.join("store/matrix-sdk-crypto.sqlite3");
    std::fs::write(database, b"not a database").unwrap();
    // Retired after the stale one, so its retirement shows the stale one's attempt is over.
    let later = other_sign_in(&core, &first, "later");
    let mut registry = core.accounts().await.unwrap();
    registry.accounts.insert(0, later);
    registry.accounts.insert(0, stale.clone());
    save_registry(&core, registry).await;

    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    wait_until_retired(&core, "later").await;

    assert_eq!(
        usable(&core, "stale").await,
        Some(false),
        "the stale sign-in waits for a later retry"
    );
    assert!(store.exists());
    core.shutdown().await;
}

#[tokio::test]
async fn retiring_a_stale_sign_in_signs_its_own_device_out() {
    let (server, _base, core, first, _events) = restorable_core().await;
    post(&server, "/_matrix/client/v3/logout")
        .once()
        .json(json!({}))
        .await;
    let stale = other_sign_in(&core, &first, "stale");
    let twin = PersistedAccount {
        session: first.session.clone(),
        ..other_sign_in(&core, &first, "twin")
    };
    let mut registry = core.accounts().await.unwrap();
    for account in [twin, stale] {
        core.save_login_tokens(&account).await.unwrap();
        registry.accounts.insert(0, account);
    }
    save_registry(&core, registry).await;

    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    wait_until_retired(&core, "stale").await;
    wait_until_retired(&core, "twin").await;

    assert_eq!(core.list_accounts().await.unwrap().len(), 1);
    server.server().verify().await;
    core.shutdown().await;
}

#[tokio::test]
async fn restoring_does_not_wait_for_a_replaced_device_to_sign_out() {
    let (server, _base, core, first, _events) = restorable_core().await;
    post(&server, "/_matrix/client/v3/logout")
        .with(ResponseTemplate::new(200).set_delay(Duration::from_secs(60)))
        .await;
    let stale = other_sign_in(&core, &first, "stale");
    let mut registry = core.accounts().await.unwrap();
    registry.accounts.insert(0, stale.clone());
    core.save_login_tokens(&stale).await.unwrap();
    save_registry(&core, registry).await;

    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    timeout(PATIENCE, async {
        while !requests(&server)
            .await
            .iter()
            .any(|request| request.url.path() == "/_matrix/client/v3/logout")
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the old device's sign-out reaches the server");

    let logins = LoginTokens::new(Path::new(&core.store_id));
    let device_id = stale.session.credentials.device_id();
    assert!(matches!(logins.read("stale", &device_id), Ok(Ok(_))));
    assert!(Path::new(&stale.store_id).exists());
    core.shutdown().await;
}

#[tokio::test]
async fn an_account_whose_store_cannot_be_deleted_stays_listed_for_another_removal() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let second = PersistedAccount {
        session: with_credential(&first.session, "user_id", "@second:example.org"),
        ..other_sign_in(&core, &first, "second")
    };
    // Disposal refuses a store outside the allocated ones.
    let unrelated = PersistedAccount {
        store_id: format!("{}-elsewhere", core.store_id),
        ..second.clone()
    };
    let mut registry = core.accounts().await.unwrap();
    registry.upsert(unrelated);
    core.save_login_tokens(&second).await.unwrap();
    save_registry(&core, registry).await;

    remove(&core, "second").await.unwrap_err();

    let mut registry = core.accounts().await.unwrap();
    let kept = registry
        .accounts
        .iter_mut()
        .find(|account| account.account_id == "second")
        .expect("an account whose store is left stays listed");
    assert!(!kept.state.usable());
    kept.store_id.clone_from(&second.store_id);
    *core.accounts.lock().await = Some(registry);
    remove(&core, "second").await.unwrap();
    assert_eq!(usable(&core, "second").await, None);
    assert!(!Path::new(&second.store_id).exists());
    core.shutdown().await;
}

#[tokio::test]
async fn a_sign_in_that_never_started_gives_back_the_one_it_replaced() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let waiting = PersistedAccount {
        state: AccountState::NeedsSignIn,
        ..other_sign_in(&core, &first, "waiting")
    };
    let mut registry = core.accounts().await.unwrap();
    registry.upsert(waiting);
    save_registry(&core, registry).await;
    let newer = other_sign_in(&core, &first, "newer");

    let replaced = core
        .persist(&newer.account_id, &newer.store_id, &newer.session, None)
        .await
        .unwrap();
    assert_eq!(replaced.all.len(), 2);
    assert_eq!(replaced.usable, ["first"]);
    core.keep_replaced(&replaced.usable).await.unwrap();

    assert_eq!(usable(&core, "first").await, Some(true));
    assert_eq!(
        usable(&core, "waiting").await,
        Some(false),
        "one that already waited still does"
    );
    core.shutdown().await;
}

#[tokio::test]
async fn a_stale_sign_in_of_another_user_keeps_its_store_and_waits() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let mut other = other_sign_in(&core, &first, "other");
    other.session = with_credential(&other.session, "user_id", "@other:example.org");
    other.state = AccountState::NeedsSignIn;
    let mut registry = core.accounts().await.unwrap();
    registry.upsert(other.clone());
    save_registry(&core, registry).await;
    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    let successor = session::base_client(&first.store_id).unwrap();

    core.retire_replaced_account("other", &successor)
        .await
        .unwrap();

    assert!(usable(&core, "other").await.is_some());
    assert!(Path::new(&other.store_id).exists());
    core.shutdown().await;
}

#[tokio::test]
async fn removing_a_twin_of_the_active_device_leaves_it_signed_in() {
    let (server, _base, core, first, _events) = restorable_core().await;
    post(&server, "/_matrix/client/v3/logout")
        .times(0)
        .json(json!({}))
        .await;
    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    let twin = PersistedAccount {
        session: first.session.clone(),
        state: AccountState::NeedsSignIn,
        ..other_sign_in(&core, &first, "twin")
    };
    let mut registry = core.accounts().await.unwrap();
    core.save_login_tokens(&twin).await.unwrap();
    registry.upsert(twin);
    save_registry(&core, registry).await;

    remove(&core, "twin").await.unwrap();

    server.server().verify().await;
    core.shutdown().await;
}

#[tokio::test]
async fn a_new_sign_in_keeps_the_one_it_replaces_until_it_is_retired() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    core.accounts().await.unwrap();
    let newer = other_sign_in(&core, &first, "newer");

    core.persist(&newer.account_id, &newer.store_id, &newer.session, None)
        .await
        .unwrap();

    assert_eq!(
        usable(&core, "first").await,
        Some(false),
        "the replaced sign-in stays until its session is retired"
    );
    assert!(Path::new(&first.store_id).exists());
    core.shutdown().await;
}

#[tokio::test]
async fn unreadable_inactive_tokens_do_not_block_other_accounts_or_removal() {
    let (_server, _base, core, first, _events) = restorable_core().await;
    let second = usable_account(
        "second",
        &account_store_id(&core.store_id, "second"),
        with_credential(&first.session, "user_id", "@second:example.org"),
    );
    let mut registry = core.accounts().await.unwrap();
    core.save_login_tokens(&second).await.unwrap();
    registry.upsert(second);
    core.write_registry(&registry).await.unwrap();
    *core.accounts.lock().await = None;
    let path = token_file(&core, "second");
    std::fs::write(&path, b"unreadable tokens").unwrap();
    let before = core.sessions.load().await.unwrap().unwrap();
    assert_eq!(core.list_accounts().await.unwrap().len(), 2);
    assert_eq!(core.restore().await.unwrap().unwrap().account_id, "first");
    core.switch_account(SwitchAccountParams {
        account_id: "second".to_owned(),
    })
    .await
    .unwrap_err();
    assert_eq!(core.active_session_info().unwrap().account_id, "first");
    assert_eq!(core.sessions.load().await.unwrap().unwrap(), before);
    assert_eq!(std::fs::read(&path).unwrap(), b"unreadable tokens");
    assert!(core.accounts().await.unwrap().accounts[1].state.usable());

    remove(&core, "second").await.unwrap();
    assert_eq!(core.list_accounts().await.unwrap().len(), 1);
    assert!(!path.exists());
    LoginTokens::new(Path::new(&core.store_id))
        .read(&first.account_id, &first.session.credentials.device_id())
        .unwrap()
        .unwrap();
    core.shutdown().await;
}

#[tokio::test]
async fn a_registry_drops_only_the_tokens_a_login_file_holds() {
    let (base, core, account) = logged_in_core().await;
    let credentials = &account.session.credentials;
    let mut registry = core.accounts().await.unwrap();
    registry.upsert(PersistedAccount {
        account_id: "unmoved".to_owned(),
        ..account.clone()
    });
    let mut empty = credentials.tokens();
    empty.access_token.clear();
    LoginTokens::new(base.path())
        .save("unmoved", &credentials.device_id(), &empty)
        .unwrap();
    core.write_registry(&registry).await.unwrap();

    let saved = core.sessions.load().await.unwrap().unwrap();
    let (saved, _) = AccountRegistry::from_bytes(&saved, &core.store_id).unwrap();
    let tokens: Vec<_> = saved
        .accounts
        .iter()
        .map(|account| {
            let tokens = account.session.credentials.tokens();
            (account.account_id.as_str(), tokens.access_token)
        })
        .collect();
    assert!(has_login_file(&base, &account));
    assert_eq!(
        tokens,
        [
            ("first", String::new()),
            ("unmoved", credentials.tokens().access_token)
        ]
    );
}

#[tokio::test]
async fn retiring_a_device_and_removing_an_account_forget_its_login_file() {
    let (base, core, account) = logged_in_core().await;
    core.needs_reauth(Some("first"), false).await.unwrap();
    assert!(has_login_file(&base, &account));
    core.needs_reauth(Some("first"), true).await.unwrap();
    assert!(!has_login_file(&base, &account));

    let (base, core, account) = logged_in_core().await;
    core.remove_saved(Some("first")).await.unwrap();
    assert!(!has_login_file(&base, &account));
}

fn saved_refresh_token(core: &Core, account: &PersistedAccount) -> Option<String> {
    let device_id = account.session.credentials.device_id();
    LoginTokens::new(Path::new(&core.store_id))
        .read(&account.account_id, &device_id)
        .ok()?
        .ok()?
        .refresh_token
}

#[derive(Default)]
struct RejectSaves {
    attempts: Arc<AtomicUsize>,
}

#[async_trait::async_trait]
impl SessionStore for RejectSaves {
    async fn load(&self) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(None)
    }
    async fn save(&self, _: Vec<u8>) -> Result<(), StoreError> {
        self.attempts.fetch_add(1, Ordering::SeqCst);
        Err(StoreError::Message("disk is full".to_owned()))
    }
    async fn clear(&self) -> Result<(), StoreError> {
        Ok(())
    }
}

#[tokio::test]
async fn rejected_tokens_stay_retired_when_the_registry_write_fails() {
    let (_store, server, _, room) = core_with_room().await;
    let base = tempfile::tempdir().unwrap();
    let (core, _) = Core::new(
        base.path().to_str().unwrap(),
        Box::new(RejectSaves::default()),
    );
    let account = usable_account("first", "unused", saved_session(&server, &room.client()));
    core.save_login_tokens(&account).await.unwrap();
    let device_id = account.session.credentials.device_id();
    *core.accounts.lock().await = Some(registry_of(Some("first"), [account]));
    core.clients.set_writer("first", 1);
    core.needs_reauth(Some("first"), true).await.unwrap_err();
    LoginTokens::new(base.path())
        .read("first", &device_id)
        .unwrap()
        .unwrap();
    let accounts = core.accounts().await.unwrap();
    assert!(accounts.active_account_id.is_none());
    assert!(!accounts.accounts[0].state.usable());
    assert!(accounts.accounts[0].state.device_gone());
    assert_eq!(core.clients.writers(), 0);
}

#[tokio::test]
async fn failed_switch_persistence_keeps_the_previous_session() {
    let (_store, server, previous_core, _) = core_with_room().await;
    let previous = previous_core.end_session().await.unwrap();
    let client = previous.client.clone();
    let sync_service = previous.sync_service.clone();
    let attempts = Arc::new(AtomicUsize::new(0));
    let (core, _events) = Core::new(
        "failure-regression",
        Box::new(RejectSaves {
            attempts: attempts.clone(),
        }),
    );
    let accounts = ["first", "second"]
        .map(|account_id| usable_account(account_id, "unused", saved_session(&server, &client)));
    *core.accounts.lock().await = Some(registry_of(Some("first"), accounts));
    let previous = Session {
        state: Arc::default(),
        ..previous
    };
    set_session(&core, Some(previous));
    start_test_session(&core, client, server.server().uri(), "second")
        .await
        .expect_err("switch must report the failed registry write");
    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    let session = core.session.snapshot().unwrap();
    assert_eq!(session.account_id, "first");
    assert!(Arc::ptr_eq(&session.sync_service, &sync_service));
    assert_eq!(
        core.accounts().await.unwrap().active_account_id.as_deref(),
        Some("first")
    );
    assert_eq!(core.lifecycle.current(), 1);
}

#[tokio::test]
async fn token_reload_reads_the_durable_session_and_refuses_retired_writers() {
    let (_store, server, core, room) = core_with_room().await;
    let client = room.client();
    let saved = saved_session(&server, &client);
    let saved = with_credential(&saved, "access_token", "rotated-access");
    let saved = with_credential(&saved, "refresh_token", "rotated-refresh");
    let account = usable_account("first", "unused", saved);
    core.save_login_tokens(&account).await.unwrap();
    *core.accounts.lock().await = Some(registry_of(None, [account]));
    core.clients.set_writer("first", 1);
    let tokens = core.reload_saved_tokens("first", 1).await.unwrap();
    assert_eq!(tokens.access_token, "rotated-access");
    assert_eq!(tokens.refresh_token.as_deref(), Some("rotated-refresh"));
    assert_ne!(
        tokens.access_token,
        client.session_tokens().unwrap().access_token
    );
    let mut empty = core.accounts().await.unwrap().accounts.remove(0);
    empty.session.credentials.discard_tokens();
    core.save_login_tokens(&empty).await.unwrap();
    core.reload_saved_tokens("first", 1).await.unwrap_err();
    core.clients.remove("first");
    let refused = core.reload_saved_tokens("first", 1).await;
    assert!(matches!(refused.unwrap_err().code, RpcCode::NotLoggedIn));
}

#[tokio::test]
async fn outgoing_credentials_survive_switch_without_resurrecting_accounts() {
    let (_store, _server, core, room) = core_with_room().await;
    let client = room.client();
    let json = |session: &PersistedSession| serde_json::to_value(session).unwrap();
    let fresh = current_session(&client, "example.org".to_owned()).unwrap();
    let stale = with_credential(&fresh, "access_token", "stale");
    let first = usable_account("first", &core.store_id, stale.clone());
    *core.accounts.lock().await = Some(registry_of(None, [first]));
    core.clients.set_writer("first", 1);
    core.lifecycle.set_current(2);
    core.persist_refreshed(&client, "example.org", "first", 1)
        .await
        .unwrap();
    let saved = core.accounts().await.unwrap();
    assert_eq!(json(&saved.accounts[0].session), json(&fresh));

    core.accounts.lock().await.as_mut().unwrap().accounts[0].session = stale.clone();
    core.clients.set_writer("first", 3);
    core.persist_refreshed(&client, "example.org", "first", 1)
        .await
        .unwrap();
    let saved = core.accounts().await.unwrap();
    assert_eq!(json(&saved.accounts[0].session), json(&stale));

    core.remove_saved(Some("first")).await.unwrap();
    core.persist_refreshed(&client, "example.org", "first", 3)
        .await
        .unwrap();
    assert!(core.accounts().await.unwrap().accounts.is_empty());
}

#[tokio::test]
async fn session_teardown_removes_thread_timelines() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server.mock_room_state_encryption().plain().mount().await;
    let room_id = room.room_id().to_owned();
    let thread_root = event_id!("$thread").to_owned();
    let timeline = session.timeline(&room_id).await.unwrap();
    session.state().timelines.threads.lock().insert(
        (room_id.clone(), thread_root.clone()),
        CachedTimeline {
            timeline: timeline.clone(),
            hidden_events: false,
        },
    );
    let cached = session
        .thread_timeline(&room_id, &thread_root)
        .await
        .unwrap();
    assert!(Arc::ptr_eq(&cached, &timeline));

    core.end_session().await;

    assert!(session.state().timelines.threads.lock().is_empty());
    let refused = session.thread_timeline(&room_id, &thread_root).await;
    assert!(matches!(refused.unwrap_err().code, RpcCode::NotLoggedIn));
}

#[tokio::test]
async fn a_slow_timeline_build_blocks_neither_another_room_nor_the_teardown() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    let slow = room.room_id().to_owned();
    let fast = room_id!("!fast:example.org").to_owned();
    server.sync_joined_room(&room.client(), &fast).await;
    let requests = AtomicUsize::new(0);
    server
        .mock_room_state_encryption()
        .respond_with(move |_: &Request| {
            let response = ResponseTemplate::new(404)
                .set_body_json(json!({"errcode":"M_NOT_FOUND", "error":"not found"}));
            if requests.fetch_add(1, Ordering::SeqCst) == 0 {
                response.set_delay(Duration::from_secs(3))
            } else {
                response
            }
        })
        .mount()
        .await;

    let mut slow_build = pin!(session.live_timeline(&slow, false));
    assert!(poll!(slow_build.as_mut()).is_pending());

    timeout(PATIENCE, session.live_timeline(&fast, false))
        .await
        .expect("another room must open while one builds")
        .unwrap();
    timeout(PATIENCE, core.end_session())
        .await
        .expect("the teardown must not wait for a build")
        .unwrap();

    let refused = slow_build.await;
    assert!(matches!(refused.unwrap_err().code, RpcCode::NotLoggedIn));
    assert!(session.state().timelines.rooms.lock().is_empty());
}

#[tokio::test]
async fn confirmed_unencrypted_rooms_still_allow_plaintext_operations() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    server.mock_room_state_encryption().plain().mount().await;
    assert!(!session.core().room_is_encrypted(&room).await.unwrap());
}

#[tokio::test]
async fn a_bookmark_in_an_encrypted_room_stores_no_message_details() {
    let (_store, server, core, room) = core_with_room().await;
    let room_id = room.room_id().to_owned();
    server
        .mock_room_state_encryption()
        .encrypted()
        .mount()
        .await;
    get_match(&server, r"/event/")
        .json(json!({
            "type": "m.room.message",
            "event_id": "$secret",
            "room_id": room_id,
            "sender": "@alice:example.org",
            "origin_server_ts": 5,
            "content": { "msgtype": "m.image", "body": "holiday.png" },
        }))
        .await;
    get_match(&server, r"/account_data/")
        .refuse(404, "M_NOT_FOUND")
        .await;
    put_match(&server, r"/account_data/").json(json!({})).await;

    core.signed_in()
        .unwrap()
        .set_bookmark(&room_id, &event_id!("$secret").to_owned(), true, 1000)
        .await
        .unwrap();

    let requests = requests(&server).await;
    let item = requests
        .iter()
        .find(|request| {
            request.method.as_str() == "PUT" && request.url.path().contains("pl.chrome.bookmark.")
        })
        .expect("bookmark item written");
    let body: Value = item.body_json().unwrap();
    assert!(body["uri"].as_str().unwrap().contains("?via="), "{body}");
    assert_eq!(body["msgtype"], Value::Null, "{body}");
    assert_eq!(body["body_preview"], Value::Null, "{body}");
}

#[tokio::test]
async fn encryption_lookup_failure_prevents_plaintext_operations() {
    let (_store, server, core, room) = core_with_room().await;
    let session = core.signed_in().unwrap();
    let room_id = room.room_id().to_owned();
    assert!(room.encryption_state().is_unknown());
    server
        .mock_room_state_encryption()
        .respond_with(
            ResponseTemplate::new(403)
                .set_body_json(json!({"errcode":"M_FORBIDDEN", "error":"state unavailable"})),
        )
        .expect(3)
        .mount()
        .await;
    get_match(&server, r"/account_data/")
        .refuse(404, "M_NOT_FOUND")
        .await;

    let secret = RoomMessageEventContent::text_plain("secret");
    let scheduled = session.schedule_message(&room_id, secret, 1000, None).await;
    let bookmarked = session
        .set_bookmark(&room_id, &event_id!("$secret").to_owned(), true, 1000)
        .await;
    let focus = Some("https://focus.example.org".to_owned());
    let joined = session.join_call(room_id, focus, None, None).await;
    for refused in [scheduled.err(), bookmarked.err(), joined.err()] {
        let error = refused.expect("the operation needs to know if the room is encrypted");
        assert!(matches!(error.code, RpcCode::Denied), "{error:?}");
    }

    let requests = requests(&server).await;
    let writes: Vec<_> = requests
        .iter()
        .filter(|request| matches!(request.method.as_str(), "PUT" | "POST"))
        .map(|request| request.url.path())
        .filter(|path| {
            path.contains("/rooms/")
                || path.contains("/account_data/")
                || path.ends_with("/openid/request_token")
        })
        .collect();
    assert!(
        writes.is_empty(),
        "unexpected plaintext operation: {writes:?}"
    );
}

#[tokio::test]
async fn a_call_still_running_when_its_session_ends_stops_with_not_logged_in() {
    let (_store, server, core, _room) = core_with_room().await;
    Mock::given(path_regex("/account_data/"))
        .respond_with(ResponseTemplate::new(200).set_delay(Duration::from_secs(30)))
        .mount(server.server())
        .await;
    let call = tokio::spawn({
        let core = core.clone();
        let event_type = "org.example.slow".to_owned();
        async move { core.run(DataParams { event_type }).await }
    });
    tokio::time::sleep(Duration::from_millis(100)).await;

    core.end_session().await;

    let outcome = timeout(PATIENCE, call)
        .await
        .expect("the call stops once its session ends")
        .unwrap();
    assert!(matches!(outcome.unwrap_err().code, RpcCode::NotLoggedIn));
}

#[tokio::test]
async fn a_running_sync_reads_as_live_only_after_a_response() {
    let (_store, _server, core, _room) = core_with_room().await;

    assert!(matches!(
        core.shown_sync_status(State::Running),
        SyncStatus::Syncing
    ));
    core.sync_fresh.store(true, Ordering::Relaxed);
    assert!(matches!(
        core.shown_sync_status(State::Running),
        SyncStatus::Live
    ));
}
