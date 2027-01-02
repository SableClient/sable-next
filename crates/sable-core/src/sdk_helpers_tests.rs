use std::collections::HashMap;
use std::fmt::Debug;
use std::io::{Cursor, Read};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use base64::Engine as _;
use futures_util::StreamExt;
use matrix_sdk::media::{MediaFormat, MediaRequestParameters};
use matrix_sdk::store::RoomLoadSettings;
use matrix_sdk::test_utils::mocks::{MatrixMockServer, RoomContextResponseTemplate};
use matrix_sdk::{Client, ClientBuilder, RoomState, SessionTokens};
use matrix_sdk_base::crypto::secret_storage::SecretStorageKey;
use matrix_sdk_base::crypto::{AttachmentDecryptor, AttachmentEncryptor};
use matrix_sdk_test::event_factory::EventFactory;
use matrix_sdk_test::{
    InvitedRoomBuilder, JoinedRoomBuilder, LeftRoomBuilder, User, stripped_state_event,
};
use matrix_sdk_ui::eyeball_im;
use matrix_sdk_ui::room_list_service::RoomListItem;
use parking_lot::Mutex;
use rstest::rstest;
use ruma::api::MatrixVersion;
use ruma::api::client::uiaa::{AuthData, Password, UserIdentifier};
use ruma::events::room::member::{MembershipState, RoomMemberEvent, RoomMemberEventContent};
use ruma::events::room::{EncryptedFile, MediaSource};
use ruma::events::{AnyStateEvent, AnySyncStateEvent, MessageLikeEventType};
use ruma::push::{NewPushRule, NewSimplePushRule, Ruleset};
use ruma::serde::Raw;
use ruma::{
    MilliSecondsSinceUnixEpoch, OwnedRoomId, RoomId, RoomVersionId, UserId, event_id,
    owned_device_id, owned_user_id, room_id, user_id,
};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::time::timeout;
use wiremock::matchers::{
    body_json, body_partial_json, header, method, path, path_regex, query_param,
    query_param_is_missing,
};
use wiremock::{Mock, Request, Respond, ResponseTemplate};

use crate::Core;
use crate::api::account::ProfilePropagationView;
use crate::api::encryption::{
    CancelIdentityResetParams, ContinueIdentityResetParams, DehydratedDeviceParams,
    RecoverIdentityParams, RenameDeviceParams, ResetIdentityParams, SetDehydratedDeviceParams,
};
use crate::api::messages::ScheduleAttachmentParams;
use crate::api::packs::SetSubscriptionsParams;
use crate::api::personas::{RemoveParams, ReorderParams, SaveParams};
use crate::api::rooms::{CreateDmParams, CreateParams, RoomKind};
use crate::api::spaces::{
    AddParams, SetChildOrderParams, SetChildSuggestedParams, SetSidebarParams, SidebarParams,
};
use crate::api::timeline::{
    SubscribeOk, SubscribeParams, SubscribeRoomListOk, SubscribeRoomListParams, TimelineFocusView,
    UnredactedEventParams, UnsubscribeParams,
};
use crate::api::{Handler, account, members, rooms, session, spaces};
use crate::dehydrated_device::PREFERENCE_EVENT;
use crate::errors::ResultExt;
use crate::link_previews::{bundled_link_previews, url_preview};
use crate::media::MAX_MEDIA_DOWNLOADS;
use crate::protocol::{
    CoreEvent, DehydratedDeviceView, FieldEdit, IdentityResetStep, MembershipView,
    NotificationModeView, OverrideTextView, RoomListItemView, RoomStateView, RpcCode, RpcError,
    SealStateView, ServerSupportView, SidebarItemView, SubscriptionId, TimelineItemContentView,
    TimelineItemView, UnredactedEventView, VectorDiff,
};
use crate::sealed_account_data::{ADK_SECRET, AccountDataKey, cache_key, cached_key, is_sealed};
use crate::signed_in::SignedIn;
use crate::store::MemorySessionStore;
use crate::test_support::{
    core_for, get, get_match, joined_client, message, next_event, post, post_match, put, put_match,
    raw, requests, sent, session_for, signed_in_core, sticky_update,
};
use crate::view::apply_diff;

const ALICE: &str = "@alice:example.org";

async fn server_and_client() -> (MatrixMockServer, Client) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().build().await;
    (server, client)
}

async fn server_with_features(version: &str, features: Value) -> (MatrixMockServer, Client) {
    let server = MatrixMockServer::new().await;
    let client = server.client_builder().no_server_versions().build().await;
    let mut versions = json!({"versions": [version]});
    versions["unstable_features"] = features;
    get(&server, "/_matrix/client/versions")
        .json(versions)
        .await;
    (server, client)
}

fn refused(status: u16, errcode: &str) -> ResponseTemplate {
    ResponseTemplate::new(status).set_body_json(json!({"errcode": errcode, "error": errcode}))
}

fn refusal<T>(result: Result<T, RpcError>) -> RpcCode {
    result.err().expect("the command was refused").code
}

fn state(sender: &str, kind: &str, key: &str, content: Value) -> Raw<AnySyncStateEvent> {
    let mut event = json!({
        "type": kind, "state_key": key, "sender": sender,
        "event_id": format!("${kind}{key}"), "origin_server_ts": 1,
    });
    event["content"] = content;
    raw(&event)
}

async fn sync_account_data(server: &MatrixMockServer, client: &Client, kind: &str, content: Value) {
    let mut event = json!({"type": kind});
    event["content"] = content;
    server
        .mock_sync()
        .ok_and_run(client, |builder| {
            builder.add_custom_global_account_data(event);
        })
        .await;
}

async fn last_body(server: &MatrixMockServer, verb: &str, endpoint: &str) -> Value {
    requests(server)
        .await
        .iter()
        .rfind(|request| request.method.as_str() == verb && request.url.path().ends_with(endpoint))
        .unwrap()
        .body_json()
        .unwrap()
}

async fn still_waits<F: Future<Output: Debug>>(pending: &mut Pin<&mut F>, reason: &str) {
    timeout(Duration::from_millis(200), pending)
        .await
        .expect_err(reason);
}

async fn preview_room(encrypted: bool) -> (MatrixMockServer, SignedIn, OwnedRoomId) {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!preview:example.org");
    server.sync_joined_room(&client, room_id).await;
    server
        .mock_authenticated_media_config()
        .ok_default()
        .mount()
        .await;
    let encryption = server.mock_room_state_encryption();
    let encryption = if encrypted {
        encryption.encrypted()
    } else {
        encryption.plain()
    };
    encryption.mount().await;
    let session = session_for(&server, client).await;
    (server, session, room_id.to_owned())
}

#[rstest]
#[tokio::test]
async fn preview_thumbnails_are_reuploaded_and_encrypted_for_encrypted_rooms(
    #[values(false, true)] encrypted: bool,
) {
    let (server, session, room_id) = preview_room(encrypted).await;
    let bytes = b"preview thumbnail";
    serve_media(&server, "example.org/temporary", bytes).await;
    post(&server, "/_matrix/media/v3/upload")
        .once()
        .json(json!({"content_uri": "mxc://example.org/persistent"}))
        .await;
    let metadata = json!({
        "og:title": "Example", "og:image": "mxc://example.org/temporary", "og:image:type": "image/png",
    });
    let previews = [url_preview("https://example.org".to_owned(), &metadata).unwrap()];

    let images = session.prepare_preview_images(&room_id, &previews).await;

    let bundles = bundled_link_previews(&previews, &images, true).unwrap();
    let legacy = bundled_link_previews(&previews, &images, false).unwrap();
    let requests = requests(&server).await;
    let upload = requests
        .iter()
        .find(|request| request.url.path() == "/_matrix/media/v3/upload")
        .unwrap();
    if encrypted {
        assert!(bundles[0].get("og:image").is_none());
        assert!(legacy[0].get("og:image").is_none());
        assert_eq!(
            legacy[0]["beeper:image:encryption"],
            bundles[0]["matrix:image:encrypted"]
        );
        assert!(legacy[0].get("matrix:image:encrypted").is_none());
        assert!(bundles[0].get("beeper:image:encryption").is_none());
        let file: EncryptedFile =
            serde_json::from_value(bundles[0]["matrix:image:encrypted"].clone()).unwrap();
        assert_eq!(file.url.as_str(), "mxc://example.org/persistent");
        assert_ne!(upload.body, bytes);
        let mut cursor = Cursor::new(&upload.body);
        let mut decrypted = Vec::new();
        AttachmentDecryptor::new(&mut cursor, file.into())
            .unwrap()
            .read_to_end(&mut decrypted)
            .unwrap();
        assert_eq!(decrypted, bytes);
    } else {
        assert_eq!(bundles[0]["og:image"], "mxc://example.org/persistent");
        assert_eq!(upload.body, bytes);
    }
}

#[rstest]
#[case::refused_upload(12, 1)]
#[case::oversized(1024 * 1024 + 1, 0)]
#[tokio::test]
async fn preview_thumbnail_failures_omit_images(#[case] size: usize, #[case] uploads: u64) {
    let (server, session, room_id) = preview_room(true).await;
    serve_media(&server, "example.org/temporary", vec![7; size]).await;
    post(&server, "/_matrix/media/v3/upload")
        .times(uploads)
        .refuse(403, "M_FORBIDDEN")
        .await;
    let metadata = json!({
        "og:title": "Example", "og:image": "mxc://example.org/temporary",
        "og:image:type": "image/png", "og:image:width": 640,
    });
    let previews = [url_preview("https://example.org".to_owned(), &metadata).unwrap()];

    let images = session.prepare_preview_images(&room_id, &previews).await;

    assert!(images.is_empty());
    for stable in [false, true] {
        let bundles = bundled_link_previews(&previews, &images, stable).unwrap();
        assert_eq!(bundles[0]["og:title"], "Example");
        for field in [
            "og:image",
            "og:image:type",
            "og:image:width",
            "matrix:image:encrypted",
            "beeper:image:encryption",
        ] {
            assert!(bundles[0].get(field).is_none(), "{field}");
        }
    }
}

#[tokio::test]
async fn post_photos_may_exceed_the_thumbnail_cap() {
    let (server, session, room_id) = preview_room(false).await;
    serve_media(&server, "example.org/photo", vec![7; 2 * 1024 * 1024]).await;
    post(&server, "/_matrix/media/v3/upload")
        .once()
        .json(json!({"content_uri": "mxc://example.org/persistent"}))
        .await;
    let metadata =
        json!({"og:type": "note", "note:content": "hi", "og:image": "mxc://example.org/photo"});
    let previews = [url_preview("https://example.org".to_owned(), &metadata).unwrap()];

    let images = session.prepare_preview_images(&room_id, &previews).await;

    let bundles = bundled_link_previews(&previews, &images, true).unwrap();
    assert_eq!(bundles[0]["og:image"], "mxc://example.org/persistent");
}

#[tokio::test]
async fn sending_keeps_the_images_ready_in_time_and_leaves_out_a_slow_one() {
    let (server, session, room_id) = preview_room(false).await;
    let images = [("a", 350), ("b", 350), ("c", 350), ("slow", 30_000)];
    for (image, delay) in images {
        get(&server, format!("{DOWNLOAD}/example.org/{image}"))
            .with(
                ResponseTemplate::new(200)
                    .set_body_bytes(b"image")
                    .set_delay(Duration::from_millis(delay)),
            )
            .await;
    }
    post(&server, "/_matrix/media/v3/upload")
        .json(json!({"content_uri": "mxc://example.org/persistent"}))
        .await;
    let previews = images.map(|(image, _)| {
        url_preview(
            format!("https://example.org/{image}"),
            &json!({"og:title": image, "og:image": format!("mxc://example.org/{image}")}),
        )
        .unwrap()
    });

    let started = Instant::now();
    let sent = session.send_preview_images(&room_id, &previews).await;

    assert!(started.elapsed() < Duration::from_secs(5));
    let mut sent: Vec<_> = sent.into_keys().collect();
    sent.sort_unstable();
    assert_eq!(
        sent,
        ["a", "b", "c"].map(|image| format!("mxc://example.org/{image}"))
    );
}

fn persona_json(id: &str, display_name: &str, avatar_url: Option<&str>) -> Value {
    json!({
        "id": id, "display_name": display_name, "avatar_url": avatar_url, "pronouns": [],
        "color_on_light": null, "color_on_dark": null, "triggers": [], "pluralkit": null,
        "last_used": null, "alternate_avatars": null
    })
}

fn catalog(profiles: Value) -> ResponseTemplate {
    let mut catalog = json!({});
    catalog["profiles"] = profiles;
    ResponseTemplate::new(200).set_body_json(catalog)
}

async fn persona_core(response: ResponseTemplate) -> (MatrixMockServer, Arc<Core>) {
    let (server, client) = server_and_client().await;
    let catalog_type = "fi.mau.msc4461.per_message_profiles.v3";
    let stale = json!({"profiles": [{"id": "stale", "displayname": "Stale"}]});
    sync_account_data(&server, &client, catalog_type, stale).await;
    get_match(
        &server,
        format!("/_matrix/client/v3/user/.*/account_data/{catalog_type}"),
    )
    .with(response)
    .await;
    get_match(
        &server,
        "/_matrix/client/v3/user/.*/account_data/fyi.cisnt.permessageprofile.*",
    )
    .json(json!({}))
    .await;
    let core = core_for(&server, client).await;
    (server, core)
}

#[tokio::test]
async fn persona_save_preserves_the_server_catalog_before_sync() {
    let stored = catalog(json!([{"id": "remote", "displayname": "Remote"}]));
    let (server, core) = persona_core(stored).await;
    put_match(&server, "").once().json(json!({})).await;
    let params: SaveParams = serde_json::from_value(json!({
        "persona": persona_json("new", "New", None),
        "base_persona": persona_json("new", "New", None)
    }))
    .unwrap();

    let saved = core.run(params).await.unwrap();

    assert_eq!(saved.len(), 2);
    assert_eq!(saved[0].id, "remote");
    assert_eq!(saved[1].id, "new");
    let body = last_body(&server, "PUT", "").await;
    assert_eq!(body["profiles"][0]["id"], "remote");
    assert_eq!(body["profiles"][1]["id"], "new");
}

#[tokio::test]
async fn persona_save_merges_a_stale_edit_with_the_server_persona() {
    let stored = json!([
        {"id": "kris", "displayname": "Kris", "avatar_url": "mxc://example.org/new"}
    ]);
    let (server, core) = persona_core(catalog(stored)).await;
    put_match(&server, "").once().json(json!({})).await;
    let params: SaveParams = serde_json::from_value(json!({
        "persona": persona_json("kris", "Kris Renamed", Some("mxc://example.org/old")),
        "base_persona": persona_json("kris", "Kris", Some("mxc://example.org/old")),
        "previous_id": "kris"
    }))
    .unwrap();

    let saved = core.run(params).await.unwrap();

    assert_eq!(saved[0].display_name, "Kris Renamed");
    assert_eq!(
        saved[0].avatar_url.as_deref(),
        Some("mxc://example.org/new")
    );
}

fn remove(id: &str) -> RemoveParams {
    RemoveParams { id: id.to_owned() }
}

fn reorder(id: &str) -> ReorderParams {
    let ids = vec![id.to_owned()];
    ReorderParams { ids }
}

#[tokio::test]
async fn persona_remove_and_reorder_read_the_server_catalog() {
    let stored = json!([
        {"id": "remote", "displayname": "Remote"}, {"id": "removed", "displayname": "Removed"}
    ]);
    let (server, core) = persona_core(catalog(stored)).await;
    put_match(&server, "").times(2).json(json!({})).await;

    let removed = core.run(remove("removed")).await.unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!(removed[0].id, "remote");
    let reordered = core.run(reorder("removed")).await.unwrap();
    assert_eq!(reordered.len(), 2);
    assert_eq!(reordered[0].id, "removed");
    assert_eq!(reordered[1].id, "remote");
}

#[tokio::test]
async fn persona_mutations_do_not_write_when_the_catalog_read_fails() {
    let (server, core) = persona_core(refused(403, "M_FORBIDDEN")).await;
    put_match(&server, "").times(0).json(json!({})).await;

    core.run(remove("stale")).await.unwrap_err();
    core.run(reorder("stale")).await.unwrap_err();
}

struct RoomList {
    core: Arc<Core>,
    events: UnboundedReceiver<CoreEvent>,
    subscription: SubscriptionId,
    rows: Vec<RoomListItemView>,
}

impl RoomList {
    async fn open(server: &MatrixMockServer, client: Client) -> Self {
        let (core, events) = signed_in_core(server, client).await;
        Self::subscribe(core, events).await
    }

    async fn subscribe(core: Arc<Core>, events: UnboundedReceiver<CoreEvent>) -> Self {
        let params = SubscribeRoomListParams::default();
        let SubscribeRoomListOk { subscription, .. } = core.run(params).await.unwrap();
        Self {
            core,
            events,
            subscription,
            rows: Vec::new(),
        }
    }

    async fn next_diffs(&mut self) -> Vec<VectorDiff<RoomListItemView>> {
        let diffs = next_event(&mut self.events, |event| match event {
            CoreEvent::RoomListDiff {
                subscription,
                diffs,
                ..
            } if subscription == self.subscription => Some(diffs),
            _ => None,
        })
        .await;
        for diff in &diffs {
            apply_diff(&mut self.rows, diff);
        }
        diffs
    }

    async fn wait_until(&mut self, shown: impl Fn(&[RoomListItemView]) -> bool) {
        while !shown(&self.rows) {
            self.next_diffs().await;
        }
    }

    async fn close(self) {
        let subscription = self.subscription;
        self.core
            .run(UnsubscribeParams { subscription })
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn room_list_keeps_joined_rooms_redirected_to_a_joined_successor() {
    let (server, client) = server_and_client().await;
    let old_id = room_id!("!old:example.org");
    let new_id = room_id!("!new:example.org");
    let grave = json!({"body": "moved", "replacement_room": new_id});
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder
                .add_joined_room(JoinedRoomBuilder::new(old_id).add_state_event(state(
                    ALICE,
                    "m.room.tombstone",
                    "",
                    grave,
                )))
                .add_joined_room(JoinedRoomBuilder::new(new_id));
        })
        .await;
    let mut list = RoomList::open(&server, client).await;

    let rooms = list
        .next_diffs()
        .await
        .into_iter()
        .find_map(|diff| match diff {
            VectorDiff::Reset { values } => Some(values),
            _ => None,
        })
        .expect("initial room list snapshot");

    let old = rooms.iter().find(|room| room.room_id == old_id).unwrap();
    assert!(old.is_tombstoned);
    assert!(matches!(old.state, RoomStateView::Joined));
    assert!(rooms.iter().any(|room| room.room_id == new_id));
    list.close().await;
}

#[tokio::test]
async fn a_synced_room_rule_reaches_the_listed_room() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!chatty:example.org");
    server.sync_joined_room(&client, room_id).await;
    let mut list = RoomList::open(&server, client.clone()).await;
    let mut next_mode = async || loop {
        let changed = list
            .next_diffs()
            .await
            .into_iter()
            .find_map(|diff| match diff {
                VectorDiff::Reset { values } => values.into_iter().next(),
                VectorDiff::Set { value, .. } => Some(value),
                _ => None,
            });
        if let Some(room) = changed {
            break room.notification.room;
        }
    };
    assert_eq!(next_mode().await, None);

    let mut rules = Ruleset::server_default(client.user_id().unwrap());
    let rule = NewPushRule::Room(NewSimplePushRule::new(room_id.to_owned(), vec![]));
    rules.insert(rule, None, None).unwrap();
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_global_account_data(EventFactory::new().push_rules(rules));
        })
        .await;

    assert_eq!(next_mode().await, Some(NotificationModeView::Mentions));
    list.close().await;
}

async fn join_requests(core: &Arc<Core>) -> Value {
    let response = core
        .call("members.subscribe_join_requests", "{}")
        .await
        .unwrap();
    let response: Value = serde_json::from_str(response.get()).unwrap();
    response["requests"].clone()
}

#[tokio::test]
async fn join_requests_include_only_moderatable_joined_knock_rooms() {
    let (server, client) = server_and_client().await;
    let own_user_id = client.user_id().unwrap();
    let own = own_user_id.as_str();
    let alice = user_id!("@alice:example.org");
    let left = room_id!("!left:example.org");
    let invited = room_id!("!invited:example.org");
    let cases = [
        (room_id!("!invite:example.org"), "knock", 0, 100, true),
        (
            room_id!("!kick:example.org"),
            "knock_restricted",
            100,
            0,
            true,
        ),
        (room_id!("!both:example.org"), "knock", 0, 0, true),
        (room_id!("!forbidden:example.org"), "knock", 100, 100, true),
        (room_id!("!private:example.org"), "invite", 0, 0, true),
        (room_id!("!public:example.org"), "public", 0, 0, true),
        (room_id!("!empty:example.org"), "knock", 0, 0, false),
        (left, "knock", 0, 0, true),
        (invited, "knock", 0, 0, true),
    ];
    for (room_id, join_rule, invite, kick, knocking) in cases {
        let factory = EventFactory::new().room(room_id).sender(own_user_id);
        let mut members = vec![factory.member(own_user_id).into_raw()];
        if knocking {
            let knock = factory.member(alice).membership(MembershipState::Knock);
            members.push(knock.display_name("Alice").into_raw());
        }
        let levels = json!({"invite": invite, "kick": kick});
        let room = JoinedRoomBuilder::new(room_id)
            .add_state_bulk(members.clone())
            .add_state_event(factory.create(own_user_id, RoomVersionId::V10))
            .add_state_event(state(
                own,
                "m.room.join_rules",
                "",
                json!({"join_rule": join_rule}),
            ))
            .add_state_event(state(own, "m.room.power_levels", "", levels));
        server.sync_room(&client, room).await;
        let eligible = matches!(join_rule, "knock" | "knock_restricted")
            && (invite == 0 || kick == 0)
            && room_id != left
            && room_id != invited;
        get(
            &server,
            format!("/_matrix/client/v3/rooms/{room_id}/members"),
        )
        .times(u64::from(eligible))
        .json(json!({"chunk": members}))
        .await;
    }
    let knock_rule = raw(&json!({
        "type": "m.room.join_rules", "state_key": "", "sender": own_user_id,
        "content": {"join_rule": "knock"}
    }));
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder
                .add_invited_room(InvitedRoomBuilder::new(invited).add_state_event(knock_rule))
                .add_left_room(LeftRoomBuilder::new(left));
        })
        .await;
    let core = core_for(&server, client).await;

    let response = join_requests(&core).await;

    assert_eq!(response["failed"], false);
    let rooms = response["rooms"].as_array().unwrap();
    assert_eq!(rooms.len(), 3);
    for (room_id, _, invite, kick, _) in cases.into_iter().take(3) {
        let group = rooms
            .iter()
            .find(|group| group["room_id"] == room_id.as_str())
            .unwrap();
        let room_id = room_id.to_owned();
        let knocking = members::ListParams {
            room_id: room_id.clone(),
            memberships: vec![MembershipView::Knock],
        };
        let members = core.run(knocking).await.unwrap();
        let permissions = core
            .run(members::PermissionsParams { room_id })
            .await
            .unwrap();
        assert_eq!(group["members"], serde_json::to_value(&members).unwrap());
        assert_eq!(
            group["permissions"],
            serde_json::to_value(&permissions).unwrap()
        );
        assert_eq!(members.len(), 1);
        assert_eq!(members[0].user_id, alice);
        assert_eq!(members[0].display_name.as_deref(), Some("Alice"));
        assert_eq!(permissions.can_invite, invite == 0);
        assert_eq!(permissions.can_kick, kick == 0);
    }
}

#[tokio::test]
async fn join_requests_keep_other_rooms_when_members_fail_to_load() {
    let (server, client) = server_and_client().await;
    let own_user_id = client.user_id().unwrap();
    let alice = user_id!("@alice:example.org");
    let good = room_id!("!good:example.org");
    let bad = room_id!("!bad:example.org");
    for room_id in [good, bad] {
        let factory = EventFactory::new().room(room_id).sender(own_user_id);
        let knock_rule = json!({"join_rule": "knock"});
        let room = JoinedRoomBuilder::new(room_id)
            .add_state_event(factory.member(own_user_id))
            .add_state_event(factory.create(own_user_id, RoomVersionId::V10))
            .add_state_event(state(
                own_user_id.as_str(),
                "m.room.join_rules",
                "",
                knock_rule,
            ));
        server.sync_room(&client, room).await;
        let response = if room_id == good {
            let own = factory.member(own_user_id).into_raw::<RoomMemberEvent>();
            let knock = factory.member(alice).membership(MembershipState::Knock);
            ResponseTemplate::new(200)
                .set_body_json(json!({"chunk": [own, knock.into_raw::<RoomMemberEvent>()]}))
        } else {
            refused(403, "M_FORBIDDEN")
        };
        get(
            &server,
            format!("/_matrix/client/v3/rooms/{room_id}/members"),
        )
        .once()
        .with(response)
        .await;
    }
    let core = core_for(&server, client).await;

    let response = join_requests(&core).await;

    assert_eq!(response["failed"], true);
    let rooms = response["rooms"].as_array().unwrap();
    assert_eq!(rooms.len(), 1);
    assert_eq!(rooms[0]["room_id"], good.as_str());
    assert_eq!(rooms[0]["members"][0]["user_id"], alice.as_str());
}

#[tokio::test]
async fn a_bridge_that_syncs_after_the_room_is_listed_reaches_its_row() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!bridged:example.org");
    server.sync_joined_room(&client, room_id).await;
    let mut list = RoomList::open(&server, client.clone()).await;
    list.wait_until(|rows| !rows.is_empty()).await;
    assert!(list.rows[0].bridge.is_none());

    for (event_id, network) in [("$first", "Signal"), ("$second", "Discord")] {
        let bridge = raw(&json!({
            "type": "m.bridge", "state_key": "bridge", "sender": "@bot:example.org",
            "event_id": event_id, "origin_server_ts": 1,
            "content": {"protocol": {"id": "x", "displayname": network}}
        }));
        let room = JoinedRoomBuilder::new(room_id).add_state_event(bridge);
        server.sync_room(&client, room).await;
        list.wait_until(|rows| {
            let bridge = rows[0].bridge.as_ref();
            bridge.is_some_and(|bridge| bridge.network == network)
        })
        .await;
    }
    list.close().await;
}

#[tokio::test]
async fn quick_member_level_changes_keep_each_other_and_unknown_fields() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!levels:example.org");
    let admin = user_id!("@admin:example.org");
    let levels = json!({
        "users": {"@admin:example.org": 100, "@demoted:example.org": 50},
        "users_default": 5,
        "com.example.extra": {"kept": true}
    });
    let factory = EventFactory::new().room(room_id);
    let room = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.create(admin, RoomVersionId::V10))
        .add_state_event(state(admin.as_str(), "m.room.power_levels", "", levels));
    server.sync_room(&client, room).await;
    put_match(&server, "/state/m.room.power_levels/?$")
        .json(json!({"event_id": "$sent"}))
        .await;
    let core = core_for(&server, client).await;

    for (user_id, power_level) in [
        ("@first:example.org", 50),
        ("@second:example.org", 25),
        ("@demoted:example.org", 5),
    ] {
        core.run(members::SetUserPowerLevelParams {
            room_id: room_id.to_owned(),
            user_id: user_id.try_into().unwrap(),
            power_level,
        })
        .await
        .unwrap();
    }

    assert_eq!(
        last_body(&server, "PUT", "").await,
        json!({
            "users": {
                "@admin:example.org": 100,
                "@first:example.org": 50,
                "@second:example.org": 25
            },
            "users_default": 5,
            "com.example.extra": {"kept": true}
        })
    );
}

#[rstest]
#[case::fetched("10", false, 200, true)]
#[case::cached("10", true, 200, true)]
#[case::missing("10", false, 404, true)]
#[case::forbidden("10", false, 403, true)]
#[case::malformed("10", false, 200, false)]
#[case::privileged_creators("12", false, 200, true)]
#[tokio::test]
async fn room_members_use_cached_or_fetched_power_levels(
    #[case] version: &str,
    #[case] cached: bool,
    #[case] status: u16,
    #[case] valid: bool,
) {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!members:example.org");
    let admin = user_id!("@admin:example.org");
    let moderator = user_id!("@moderator:example.org");
    let factory = EventFactory::new().room(room_id).sender(admin);
    let levels = json!({"users": {admin: 100, moderator: 50}});
    let mut room = JoinedRoomBuilder::new(room_id)
        .add_state_event(factory.member(admin))
        .add_state_event(factory.member(moderator))
        .add_state_event(factory.create(admin, version.try_into().unwrap()));
    if cached {
        let levels = levels.clone();
        room = room.add_state_event(state(admin.as_str(), "m.room.power_levels", "", levels));
    }
    server.sync_room(&client, room).await;
    server
        .mock_get_members()
        .ok(vec![
            factory.member(admin).into_raw(),
            factory.member(moderator).into_raw(),
        ])
        .mount()
        .await;
    let response = match status {
        403 => refused(403, "M_FORBIDDEN"),
        404 => refused(404, "M_NOT_FOUND"),
        _ if !valid => {
            ResponseTemplate::new(200).set_body_json(json!({"users": {moderator: "invalid"}}))
        }
        _ => ResponseTemplate::new(200).set_body_json(levels),
    };
    get(
        &server,
        format!("/_matrix/client/v3/rooms/{room_id}/state/m.room.power_levels/"),
    )
    .times(u64::from(!cached))
    .with(response)
    .await;

    let room = client.get_room(room_id).unwrap();
    let core = core_for(&server, client).await;
    let members = core
        .run(members::ListParams {
            room_id: room_id.to_owned(),
            memberships: vec![],
        })
        .await
        .unwrap();

    let admin_level = if version == "12" {
        9_007_199_254_740_992
    } else {
        100
    };
    let moderator_level = if status == 200 && valid { 50 } else { 0 };
    for (user_id, level) in [(admin, admin_level), (moderator, moderator_level)] {
        let member = members
            .iter()
            .find(|member| member.user_id == user_id)
            .unwrap();
        assert_eq!(member.power_level, level, "{user_id}");
    }
    if cached || status != 200 || !valid {
        let expected = room
            .members_no_sync(matrix_sdk::RoomMemberships::JOIN)
            .await
            .unwrap();
        let nicknames = crate::nicknames::Nicknames::default();
        let expected: Vec<_> = expected
            .iter()
            .map(|member| crate::view::member_view(member, &nicknames))
            .collect();
        assert_eq!(
            serde_json::to_value(members).unwrap(),
            serde_json::to_value(expected).unwrap()
        );
    }
}

#[tokio::test]
async fn device_rename_updates_pusher_state() {
    let (server, client) = server_and_client().await;
    let device_id = client.device_id().unwrap().to_owned();
    put(&server, format!("/_matrix/client/v3/devices/{device_id}"))
        .and(body_json(json!({"display_name": "Work phone"})))
        .once()
        .json(json!({}))
        .await;
    get(&server, "/_matrix/client/v3/devices")
        .once()
        .json(json!({"devices": [{"device_id": device_id, "display_name": "Work phone"}]}))
        .await;
    let (core, mut events) = signed_in_core(&server, client).await;

    core.run(RenameDeviceParams {
        device_id: device_id.clone(),
        display_name: "Work phone".to_owned(),
    })
    .await
    .unwrap();

    let CoreEvent::DevicesChanged { devices } = events.try_recv().unwrap() else {
        panic!("expected refreshed devices after renaming");
    };
    let device = devices.iter().find(|device| device.is_own).unwrap();
    assert_eq!(device.device_id, device_id);
    assert_eq!(device.display_name.as_deref(), Some("Work phone"));
}

#[tokio::test]
async fn devices_without_uploaded_crypto_keys_remain_visible() {
    let (server, client) = server_and_client().await;
    get(&server, "/_matrix/client/v3/devices").once().json(json!({"devices": [
        {"device_id": "NO_KEYS", "display_name": "New phone", "last_seen_ts": 123, "last_seen_ip": "192.0.2.1"}
    ]})).await;
    let devices = crate::verification::own_devices(&client).await;
    let device = devices
        .iter()
        .find(|device| device.device_id == "NO_KEYS")
        .expect("server device is visible without crypto keys");
    assert!(!device.is_verified);
    assert!(!device.cross_signed);
    assert_eq!(device.display_name.as_deref(), Some("New phone"));
    assert_eq!(device.last_seen_ts, Some(123));
}

#[tokio::test]
async fn local_devices_never_ask_the_server() {
    let (server, client) = server_and_client().await;
    get(&server, "/_matrix/client/v3/devices")
        .times(0)
        .json(json!({"devices": []}))
        .await;
    let devices = crate::verification::local_own_devices(&client).await;
    let own = devices.iter().find(|device| device.is_own).unwrap();
    assert_eq!(Some(own.device_id.as_ref()), client.device_id());
    assert!(own.has_keys);
}

async fn stored_space(children: &[&str]) -> (MatrixMockServer, TempDir, Client) {
    let server = MatrixMockServer::new().await;
    let store = tempfile::tempdir().unwrap();
    let client = server
        .client_builder()
        .on_builder(|builder| builder.sqlite_store(store.path(), None))
        .build()
        .await;
    let create = json!({"type": "m.space", "room_version": "10", "creator": ALICE});
    let mut space = JoinedRoomBuilder::new(room_id!("!space:example.org")).add_state_event(state(
        ALICE,
        "m.room.create",
        "",
        create,
    ));
    for child in children {
        let via = json!({"via": ["example.org"]});
        space = space.add_state_event(state(ALICE, "m.space.child", child, via));
    }
    server.sync_room(&client, space).await;
    (server, store, client)
}

#[tokio::test]
async fn unreadable_space_children_keep_the_last_edges() {
    let (_server, store, client) = stored_space(&["!a:example.org", "!b:example.org"]).await;
    let room_id = room_id!("!space:example.org");
    let diffs = [eyeball_im::VectorDiff::Set {
        index: 0,
        value: RoomListItem::from(client.get_room(room_id).unwrap()),
    }];
    let mut cache = HashMap::new();
    crate::room_view::enrich_room_batch(&diffs, &mut cache).await;
    assert_eq!(cache[room_id].children.len(), 2);
    assert!(!cache[room_id].children_stale);

    rusqlite::Connection::open(store.path().join("matrix-sdk-state.sqlite3"))
        .unwrap()
        .execute_batch("ALTER TABLE state_event RENAME TO state_event_gone")
        .unwrap();
    crate::room_view::enrich_room_batch(&diffs, &mut cache).await;

    assert_eq!(cache[room_id].children.len(), 2);
    assert!(cache[room_id].children_stale);
}

#[tokio::test]
async fn space_row_follows_whether_the_account_may_add_children() {
    let (server, client) = server_and_client().await;
    let space_id = room_id!("!space:example.org");
    let me = client.user_id().unwrap().to_string();
    let create = json!({"type": "m.space", "room_version": "10", "creator": ALICE});
    let space = JoinedRoomBuilder::new(space_id).add_state_bulk([
        state(ALICE, "m.room.create", "", create),
        state(ALICE, "m.room.member", &me, json!({"membership": "join"})),
        state(
            ALICE,
            "m.room.power_levels",
            "",
            json!({"state_default": 50}),
        ),
    ]);
    server.sync_room(&client, space).await;
    let mut list = RoomList::open(&server, client.clone()).await;
    let manageable = |rows: &[RoomListItemView]| {
        rows.iter()
            .find(|row| row.room_id == space_id)
            .map(|row| row.can_manage_children)
    };
    list.wait_until(|rows| manageable(rows).is_some()).await;
    assert_eq!(manageable(&list.rows), Some(false));

    let granted = raw(&json!({
        "type": "m.room.power_levels", "state_key": "", "sender": ALICE,
        "event_id": "$levels-granted", "origin_server_ts": 1,
        "content": {"state_default": 50, "users": {me: 50}}
    }));
    let space = JoinedRoomBuilder::new(space_id).add_state_event(granted);
    server.sync_room(&client, space).await;
    list.wait_until(|rows| manageable(rows) == Some(true)).await;
    list.close().await;
}

fn lists(rows: &[RoomListItemView], space_id: &RoomId, child: &RoomId) -> bool {
    let space = rows.iter().find(|row| row.room_id == space_id);
    space.is_some_and(|space| {
        let mut children = space.space_children.iter();
        children.any(|edge| edge.room_id == child.as_str())
    })
}

#[tokio::test]
async fn room_list_updates_when_a_parent_claim_is_added_and_revoked() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!room:example.org");
    let space_id = room_id!("!space:example.org");
    let create = json!({"type": "m.space", "room_version": "12"});
    let space = JoinedRoomBuilder::new(space_id).add_state_bulk([
        state(ALICE, "m.room.create", "", create),
        state(ALICE, "m.room.member", ALICE, json!({"membership": "join"})),
        state(
            ALICE,
            "m.room.power_levels",
            "",
            json!({"state_default": 50}),
        ),
    ]);
    server.sync_room(&client, space).await;
    server.sync_joined_room(&client, room_id).await;
    let mut list = RoomList::open(&server, client.clone()).await;
    list.wait_until(|rows| {
        [room_id, space_id]
            .iter()
            .all(|id| rows.iter().any(|row| row.room_id == *id))
    })
    .await;

    let via = json!({"via": ["example.org"]});
    let claim = state(ALICE, "m.space.parent", space_id.as_str(), via);
    let room = JoinedRoomBuilder::new(room_id).add_state_event(claim);
    server.sync_room(&client, room).await;
    list.wait_until(|rows| lists(rows, space_id, room_id)).await;

    let left = state(
        ALICE,
        "m.room.member",
        ALICE,
        json!({"membership": "leave"}),
    );
    let space = JoinedRoomBuilder::new(space_id).add_state_event(left);
    server.sync_room(&client, space).await;
    list.wait_until(|rows| {
        rows.iter().any(|row| row.room_id == space_id) && !lists(rows, space_id, room_id)
    })
    .await;
    list.close().await;
}

#[tokio::test]
async fn room_list_resolves_missing_parent_state_without_waiting_for_the_network() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!room:example.org");
    let space_id = room_id!("!space:example.org");
    let create = json!({"type": "m.space", "room_version": "12"});
    let create = state(ALICE, "m.room.create", "", create);
    let space = JoinedRoomBuilder::new(space_id).add_state_event(create.clone());
    server.sync_room(&client, space).await;
    let via = json!({"via": ["example.org"]});
    let claim = state(ALICE, "m.space.parent", space_id.as_str(), via);
    let room = JoinedRoomBuilder::new(room_id).add_state_event(claim);
    server.sync_room(&client, room).await;
    get(
        &server,
        format!("/_matrix/client/v3/rooms/{space_id}/state"),
    )
    .with(
        ResponseTemplate::new(200)
            .set_delay(Duration::from_secs(2))
            .set_body_json([
                create,
                state(ALICE, "m.room.member", ALICE, json!({"membership": "join"})),
                state(
                    ALICE,
                    "m.room.power_levels",
                    "",
                    json!({"state_default": 50}),
                ),
            ]),
    )
    .await;
    let mut list = RoomList::open(&server, client).await;

    timeout(Duration::from_millis(1500), list.next_diffs())
        .await
        .expect("room list should not wait for parent state");

    list.wait_until(|rows| lists(rows, space_id, room_id)).await;
    list.close().await;
}

async fn close_stores(core: &Core, client: &Client) {
    core.activity.set_stores_open(false);
    client.pause().await.unwrap();
}

async fn reopen_stores(core: &Core, client: &Client) {
    client.resume().await.unwrap();
    core.activity.set_stores_open(true);
}

#[tokio::test]
async fn local_read_waits_for_open_stores() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let core = core_for(&server, client.clone()).await;
    close_stores(&core, &client).await;
    let ran = AtomicBool::new(false);

    let pending = core.with_open_stores(async || {
        assert!(core.activity.stores_open());
        assert!(core.activity.reading_stores());
        ran.store(true, Ordering::SeqCst);
        client.state_store().get_custom_value(b"missing").await
    });
    tokio::pin!(pending);
    still_waits(&mut pending, "the read waits for reopened stores").await;
    assert!(!ran.load(Ordering::SeqCst));

    reopen_stores(&core, &client).await;
    assert_eq!(pending.await.unwrap(), None);
    assert!(ran.load(Ordering::SeqCst));
    assert!(!core.activity.reading_stores());
}

#[tokio::test]
async fn a_command_sent_while_the_stores_are_closed_waits_for_them() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let core = core_for(&server, client.clone()).await;
    close_stores(&core, &client).await;

    let pending = core.call("members.subscribe_join_requests", "{}");
    tokio::pin!(pending);
    still_waits(&mut pending, "the command waits for reopened stores").await;

    reopen_stores(&core, &client).await;
    pending.await.unwrap();
}

#[tokio::test]
async fn background_work_stops_when_the_stores_close() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let core = core_for(&server, client).await;

    assert_eq!(core.until_stores_close(async { 1 }).await, Some(1));

    let work = core.until_stores_close(std::future::pending::<()>());
    tokio::pin!(work);
    still_waits(&mut work, "the work runs while the stores are open").await;

    core.activity.set_stores_open(false);
    assert_eq!(work.await, None);
}

#[tokio::test]
async fn space_sidebar_waits_for_stores_to_reopen() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let spaces = ["!second:example.org", "!space:example.org"];
    let layout = json!({"sidebar": spaces});
    sync_account_data(&server, &client, "in.cinny.spaces", layout).await;
    let core = core_for(&server, client.clone()).await;
    close_stores(&core, &client).await;

    let pending = core.run(SidebarParams {});
    tokio::pin!(pending);
    still_waits(&mut pending, "the layout read waits for reopened stores").await;

    reopen_stores(&core, &client).await;
    assert_eq!(
        pending.await.unwrap(),
        spaces.map(|space| SidebarItemView::Space {
            room_id: space.into()
        })
    );
}

#[tokio::test]
async fn a_local_read_does_not_wait_for_sync_to_start_or_stop() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let core = core_for(&server, client.clone()).await;
    let _starting_sync = core.hold_supervisor().await;

    let read =
        core.with_open_stores(async || client.state_store().get_custom_value(b"missing").await);
    let read = timeout(Duration::from_secs(5), read)
        .await
        .expect("a store read must not queue behind a sync transition");
    assert_eq!(read.unwrap(), None);
}

#[tokio::test]
async fn space_sidebar_does_not_read_while_stores_are_closing() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let core = core_for(&server, client.clone()).await;
    let closing = core.activity.closing_stores().await;

    let pending = core.run(SidebarParams {});
    tokio::pin!(pending);
    still_waits(&mut pending, "the layout read waits for the closing stores").await;

    close_stores(&core, &client).await;
    drop(closing);
    still_waits(&mut pending, "the layout read waits for reopened stores").await;

    reopen_stores(&core, &client).await;
    assert_eq!(pending.await.unwrap(), []);
}

#[tokio::test]
async fn voice_room_roster_follows_sticky_members_without_joining() {
    let (server, client) = server_and_client().await;
    server.mock_room_state_encryption().plain().mount().await;
    let room_id = room_id!("!voice:example.org");
    let now = u64::from(MilliSecondsSinceUnixEpoch::now().get());
    let alice = user_id!("@alice:example.org");
    let bob = user_id!("@bob:example.org");
    let create = json!({"creator": ALICE, "room_version": "10", "type": "org.matrix.msc3417.call"});
    let slot = serde_json::to_value(matrix_calls::room_slot::OpenSlot::new(false)).unwrap();
    let joined = |user: &UserId| {
        let membership = json!({"membership": "join"});
        state(user.as_str(), "m.room.member", user.as_str(), membership)
    };
    let legacy = raw(&json!({
        "type": "org.matrix.msc3401.call.member", "sender": alice,
        "state_key": "_@alice:example.org_phone_m.call", "event_id": "$legacy", "origin_server_ts": now - 3,
        "content": {"application": "m.call", "scope": "m.room", "call_id": "", "device_id": "phone",
            "created_ts": now - 3, "expires": 60_000, "focus_active": {"type": "livekit", "focus_selection": "oldest_membership"},
            "foci_preferred": []}
    }));
    let room = JoinedRoomBuilder::new(room_id).add_state_bulk([
        state(ALICE, "m.room.create", "", create),
        state(ALICE, "m.rtc.slot", "m.call#room", slot),
        joined(alice),
        joined(bob),
        legacy,
    ]);
    let room = server.sync_room(&client, room).await;
    assert_eq!(room.active_room_call_participants(), [alice]);
    let membership = |sender: &UserId, id: &str, ts: u64, sharing: bool| {
        json!({
            "type": "m.rtc.member", "sender": sender, "event_id": id, "origin_server_ts": ts,
            "msc4354_sticky": {"duration_ms": 60_000},
            "content": {"msc4354_sticky_key": "member", "slot_id": "m.call#room",
                "application": {"type": "m.call"}, "member": {"id": "member", "membership": "join"},
                "org.sable.screen_sharing": sharing}
        })
    };
    sticky_update(&room, vec![membership(alice, "$a", now - 2, false)]).await;
    let mut list = RoomList::open(&server, client).await;
    let shows = |rows: &[RoomListItemView], participants: &[&UserId], sharers: &[&UserId]| {
        rows.iter().any(|row| {
            row.room_id == room_id
                && row.call_participants == participants
                && row.screen_sharers == sharers
        })
    };
    list.wait_until(|rows| shows(rows, &[alice], &[])).await;

    let mut event = membership(bob, "$b", now - 1, true);
    sticky_update(&room, vec![event.clone()]).await;
    list.wait_until(|rows| shows(rows, &[alice, bob], &[bob]))
        .await;

    event["event_id"] = "$leave".into();
    event["origin_server_ts"] = now.into();
    event["content"] = json!({"msc4354_sticky_key": "member"});
    sticky_update(&room, vec![event]).await;
    list.wait_until(|rows| shows(rows, &[alice], &[])).await;
    list.close().await;
}

#[tokio::test]
async fn room_list_waits_for_stores_to_open() {
    let (server, _store, client) = stored_space(&["!child:example.org"]).await;
    let (core, events) = signed_in_core(&server, client.clone()).await;
    let session = core.signed_in().unwrap();
    close_stores(&core, &client).await;

    let subscribing = tokio::spawn({
        let core = core.clone();
        async move { core.run(SubscribeRoomListParams::default()).await }
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!subscribing.is_finished());
    assert!(session.state().push_rules.lock().await.is_none());

    reopen_stores(&core, &client).await;
    let mut list = RoomList {
        core,
        events,
        subscription: subscribing.await.unwrap().unwrap().subscription,
        rows: Vec::new(),
    };
    let diffs = list.next_diffs().await;
    let [VectorDiff::Reset { values }] = diffs.as_slice() else {
        panic!("expected initial room list, got {diffs:?}");
    };
    assert_eq!(values.len(), 1);
    assert_eq!(values[0].space_children[0].room_id, "!child:example.org");
    list.close().await;
}

fn live(room_id: &RoomId) -> SubscribeParams {
    SubscribeParams {
        room_id: room_id.to_owned(),
        focus: TimelineFocusView::Live,
        hidden_events: false,
    }
}

#[tokio::test]
async fn timeline_waits_for_stores_to_open() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!room:example.org");
    let client = joined_client(&server, &[room_id]).await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    core.activity.set_stores_open(false);

    let pending = core.run(live(room_id));
    tokio::pin!(pending);
    still_waits(&mut pending, "subscribing waits for the stores").await;
    assert!(session.state().timelines.rooms.lock().is_empty());

    core.activity.set_stores_open(true);
    let opened = timeout(Duration::from_secs(5), pending).await.unwrap();
    let SubscribeOk { subscription, .. } = opened.unwrap();
    core.run(UnsubscribeParams { subscription }).await.unwrap();
}

#[tokio::test]
async fn room_list_retries_stale_spaces_when_stores_reopen() {
    let (server, store, client) = stored_space(&["!child:example.org"]).await;
    let (core, events) = signed_in_core(&server, client).await;
    let database =
        rusqlite::Connection::open(store.path().join("matrix-sdk-state.sqlite3")).unwrap();
    database
        .execute_batch("ALTER TABLE state_event RENAME TO state_event_gone")
        .unwrap();

    let mut list = RoomList::subscribe(core, events).await;
    let diffs = list.next_diffs().await;
    let [VectorDiff::Reset { values }] = diffs.as_slice() else {
        panic!("expected initial room list, got {diffs:?}");
    };
    assert_eq!(values.len(), 1);
    assert_eq!(values[0].space_children, Vec::new());

    list.core.activity.set_stores_open(false);
    database
        .execute_batch("ALTER TABLE state_event_gone RENAME TO state_event")
        .unwrap();
    list.core.activity.set_stores_open(true);
    let diffs = list.next_diffs().await;
    let [VectorDiff::Set { index: 0, value }] = diffs.as_slice() else {
        panic!("expected recovered space, got {diffs:?}");
    };
    assert_eq!(value.space_children[0].room_id, "!child:example.org");

    list.core.activity.set_stores_open(false);
    list.core.activity.set_stores_open(true);
    timeout(Duration::from_millis(200), list.next_diffs())
        .await
        .expect_err("a recovered space is not sent again");
    list.close().await;
}

#[test]
fn space_child_ties_follow_ruma_room_id_order() {
    let events = ["!z:example.org", "!a:example.org"].map(|room| {
        raw(&json!({
            "type": "m.space.child", "state_key": room, "origin_server_ts": 1, "sender": "@alice:example.org",
            "content": {"via": ["example.org"], "order": "same"}
        }))
    });
    let edges = crate::view::hierarchy_child_edges(&events);
    assert_eq!(
        edges
            .iter()
            .map(|edge| edge.room_id.as_str())
            .collect::<Vec<_>>(),
        ["!a:example.org", "!z:example.org"]
    );
}

#[tokio::test]
async fn event_focus_clears_its_explicit_sync_subscription_after_unsubscribing() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!focus:example.org");
    let target = event_id!("$target");
    let client = joined_client(&server, &[room_id]).await;
    let factory = EventFactory::new().room(room_id).sender(User::Alice);
    let event = factory.text_msg("target").event_id(target).into_event();
    server
        .mock_room_event_context()
        .match_event_id()
        .ok(RoomContextResponseTemplate::new(event))
        .mount()
        .await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    let params = SubscribeParams {
        focus: TimelineFocusView::Event {
            event_id: target.to_owned(),
        },
        ..live(room_id)
    };
    let SubscribeOk { subscription, .. } = core.run(params).await.unwrap();
    post_match(&server, ".*sync.*")
        .json(json!({"pos": "p1", "rooms": {}}))
        .await;
    let sync = session.sync_service();
    let room_list = sync.room_list_service();
    let stream = room_list.sync();
    futures_util::pin_mut!(stream);

    stream.next().await.unwrap().unwrap();
    let body = last_body(&server, "POST", "/sync").await;
    assert_eq!(
        body["room_subscriptions"][room_id.as_str()]["timeline_limit"],
        20
    );

    core.run(UnsubscribeParams { subscription }).await.unwrap();
    stream.next().await.unwrap().unwrap();
    let body = last_body(&server, "POST", "/sync").await;
    assert!(body["room_subscriptions"].get(room_id.as_str()).is_none());
}

#[tokio::test]
async fn an_open_room_is_resubscribed_after_the_sync_session_expires() {
    let server = MatrixMockServer::new().await;
    let room_id = room_id!("!open:example.org");
    let client = joined_client(&server, &[room_id]).await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    core.run(live(room_id)).await.unwrap();
    post_match(&server, ".*sync.*")
        .json(json!({"pos": "p1", "rooms": {}}))
        .await;
    let sync = session.sync_service();
    sync.expire_sessions().await;

    session.resubscribe_timeline_rooms().await;
    let room_list = sync.room_list_service();
    let stream = room_list.sync();
    futures_util::pin_mut!(stream);
    stream.next().await.unwrap().unwrap();

    let body = last_body(&server, "POST", "/sync").await;
    assert!(body["room_subscriptions"].get(room_id.as_str()).is_some());
}

#[tokio::test]
async fn scheduled_listing_refreshes_credentials_and_omits_finalized_events() {
    let server = MatrixMockServer::new().await;
    let client = server
        .client_builder()
        .unlogged()
        .no_server_versions()
        .on_builder(ClientBuilder::handle_refresh_tokens)
        .build()
        .await;
    let mut session = matrix_sdk::test_utils::client::mock_matrix_session();
    session.tokens = SessionTokens {
        access_token: "expired".into(),
        refresh_token: Some("refresh".into()),
    };
    client
        .matrix_auth()
        .restore_session(session, RoomLoadSettings::default())
        .await
        .unwrap();
    get(&server, "/_matrix/client/versions")
        .json(json!({"versions": ["v1.13"], "unstable_features": {"org.matrix.msc4140": true}}))
        .await;
    let endpoint = "/_matrix/client/unstable/org.matrix.msc4140/delayed_events";
    get(&server, endpoint)
        .and(header("authorization", "Bearer expired"))
        .once()
        .with(ResponseTemplate::new(401).set_body_json(
            json!({"errcode": "M_UNKNOWN_TOKEN", "error": "expired", "soft_logout": true}),
        ))
        .await;
    post(&server, "/_matrix/client/v3/refresh")
        .once()
        .json(json!({"access_token": "fresh", "refresh_token": "next"}))
        .await;
    let pending = json!({"delay_id": "pending", "room_id": "!room:example.org", "type": "m.room.message", "content": {"msgtype": "m.text", "body": "later", "format": "org.matrix.custom.html", "formatted_body": "<b>later</b>", "m.relates_to": {"m.in_reply_to": {"event_id": "$parent"}}}, "delay": 5000, "running_since": 1000});
    let mut finalized = pending.clone();
    finalized["delay_id"] = json!("done");
    finalized["finalised_ts"] = json!(6000);
    get(&server, endpoint)
        .and(header("authorization", "Bearer fresh"))
        .once()
        .json(json!({"delayed_events": [pending, finalized]}))
        .await;
    let session = session_for(&server, client).await;
    let messages = session.scheduled_messages(None).await.unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].delay_id, "pending");
    assert_eq!(messages[0].body, "later");
    assert_eq!(
        messages[0].in_reply_to.as_deref(),
        Some(event_id!("$parent"))
    );
    assert!(messages[0].silent_reply);
}

#[tokio::test]
async fn scheduled_attachments_keep_the_spoiler_on_the_wire() {
    let features = json!({"org.matrix.msc4140": true});
    let (server, client) = server_with_features("v1.13", features).await;
    let room_id = room_id!("!scheduled-spoiler:example.org");
    server
        .mock_get_homeserver_capabilities()
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"capabilities": {
            "org.matrix.msc4140.delayed_events": {"max_delay_ms": 86_400_000, "max_scheduled": 10}
        }})))
        .mount()
        .await;
    server.sync_joined_room(&client, room_id).await;
    server.mock_room_state_encryption().plain().mount().await;
    put_match(&server, r"/rooms/.*/delayed_event/m\.room\.message/")
        .and(body_partial_json(json!({"content": {
            "msgtype": "m.image", "page.codeberg.everypizza.msc4193.spoiler": true
        }})))
        .once()
        .json(json!({"delay_id": "spoiled"}))
        .await;
    let session = session_for(&server, client).await;
    let params: ScheduleAttachmentParams = serde_json::from_value(json!({
        "room_id": room_id, "filename": "a.png", "mime": "image/png",
        "url": "mxc://example.org/abc", "size": 7, "spoiler": true, "delay_ms": 1000
    }))
    .unwrap();

    let delay_id = session.schedule_attachment(params).await.unwrap();

    assert_eq!(delay_id, "spoiled");
}

#[tokio::test]
async fn pack_subscriptions_are_not_rewritten_from_the_store_when_the_server_read_fails() {
    let (server, client) = server_and_client().await;
    let stored = json!({"rooms": {"!stored:example.org": {"pack": {}}}});
    sync_account_data(&server, &client, "im.ponies.emote_rooms", stored).await;
    mount_document(&server, refused(403, "M_FORBIDDEN"), 0).await;
    let core = core_for(&server, client).await;
    let params: SetSubscriptionsParams = serde_json::from_value(json!({
        "added": [{"room_id": "!added:example.org", "state_key": "pack"}],
        "removed": []
    }))
    .unwrap();

    core.run(params).await.unwrap_err();
}

const TEST_DOCUMENT: &str = "org.example.document";

async fn mount_document(server: &MatrixMockServer, get: ResponseTemplate, puts: u64) {
    get_match(server, "/_matrix/client/v3/user/.*/account_data/.*")
        .with(get)
        .await;
    put_match(server, "").times(puts).json(json!({})).await;
}

#[rstest]
#[case::failed(refused(403, "M_FORBIDDEN"))]
#[case::malformed(ResponseTemplate::new(200).set_body_json(json!([1])))]
#[tokio::test]
async fn updating_account_data_refuses_a_failed_or_malformed_server_read(
    #[case] read: ResponseTemplate,
) {
    let (server, client) = server_and_client().await;
    mount_document(&server, read, 0).await;
    let session = session_for(&server, client).await;

    session
        .update_account_data(&[TEST_DOCUMENT], "test", async |_| {
            Ok(Some(json!({"a": 1})))
        })
        .await
        .unwrap_err();
}

#[tokio::test]
async fn updating_an_absent_account_document_starts_from_nothing() {
    let (server, client) = server_and_client().await;
    mount_document(&server, refused(404, "M_NOT_FOUND"), 1).await;
    let session = session_for(&server, client).await;

    let written = session
        .update_account_data(&[TEST_DOCUMENT], "test", async |current| {
            assert!(current.is_none());
            Ok(Some(json!({"a": 1})))
        })
        .await
        .unwrap();

    assert_eq!(written, Some(json!({"a": 1})));
}

async fn sync_dm(server: &MatrixMockServer, client: &Client, room_id: &RoomId, users: &[&str]) {
    let direct: HashMap<_, _> = users.iter().map(|user| (user, [room_id])).collect();
    server
        .mock_sync()
        .ok_and_run(client, |builder| {
            builder
                .add_joined_room(JoinedRoomBuilder::new(room_id))
                .add_custom_global_account_data(json!({"type": "m.direct", "content": direct}));
        })
        .await;
}

fn dm_with_bob(encrypted: Option<bool>, encrypt_new: bool) -> CreateDmParams {
    CreateDmParams {
        user_id: owned_user_id!("@bob:example.org"),
        encrypted,
        encrypt_new,
    }
}

#[tokio::test]
async fn messaging_a_user_reuses_the_dm_that_already_exists() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!existing-dm:example.org");
    sync_dm(&server, &client, room_id, &["@bob:example.org"]).await;
    let core = core_for(&server, client).await;

    let found = core.run(dm_with_bob(None, true)).await.unwrap();

    assert_eq!(found, room_id.as_str());
}

#[tokio::test]
async fn an_unencrypted_dm_request_reuses_an_unencrypted_dm() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!plain-dm:example.org");
    sync_dm(&server, &client, room_id, &["@bob:example.org"]).await;
    let core = core_for(&server, client).await;

    let found = core.run(dm_with_bob(Some(false), true)).await.unwrap();

    assert_eq!(found, room_id.as_str());
}

async fn mock_dm_with_bob(server: &MatrixMockServer) {
    get(server, "/_matrix/client/v3/profile/@bob:example.org")
        .json(json!({}))
        .await;
    put_match(server, r"/account_data/m\.direct$")
        .json(json!({}))
        .await;
}

#[tokio::test]
async fn a_new_dm_makes_the_invitee_a_creator() {
    let (server, client) = server_and_client().await;
    mock_dm_with_bob(&server).await;
    post(&server, "/_matrix/client/v3/createRoom")
        .and(body_partial_json(json!({
            "creation_content": {"additional_creators": ["@bob:example.org"]}
        })))
        .once()
        .json(json!({"room_id": "!new-dm:example.org"}))
        .await;
    let core = core_for(&server, client).await;

    let created = core.run(dm_with_bob(None, false)).await.unwrap();

    assert_eq!(created, "!new-dm:example.org");
}

#[tokio::test]
async fn messaging_a_user_skips_a_group_dm_they_are_in() {
    let (server, client) = server_and_client().await;
    let group = room_id!("!group-dm:example.org");
    sync_dm(
        &server,
        &client,
        group,
        &["@bob:example.org", "@carol:example.org"],
    )
    .await;
    mock_dm_with_bob(&server).await;
    post(&server, "/_matrix/client/v3/createRoom")
        .once()
        .json(json!({"room_id": "!new-dm:example.org"}))
        .await;
    let core = core_for(&server, client).await;

    let created = core.run(dm_with_bob(None, false)).await.unwrap();

    assert_eq!(created, "!new-dm:example.org");
}

#[tokio::test]
async fn memberships_follow_the_server_joined_rooms() {
    let (server, client) = server_and_client().await;
    let stale = room_id!("!stale:example.org");
    let kept = room_id!("!kept:example.org");
    let rejoined = room_id!("!rejoined:example.org");
    let accepted = room_id!("!accepted:example.org");
    let pending = room_id!("!pending:example.org");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder
                .add_joined_room(JoinedRoomBuilder::new(stale))
                .add_joined_room(JoinedRoomBuilder::new(kept))
                .add_left_room(LeftRoomBuilder::new(rejoined))
                .add_invited_room(InvitedRoomBuilder::new(accepted))
                .add_invited_room(InvitedRoomBuilder::new(pending));
        })
        .await;
    get(&server, "/_matrix/client/v3/joined_rooms")
        .once()
        .json(json!({"joined_rooms": [kept, rejoined, accepted]}))
        .await;

    crate::rooms::reconcile_memberships(&client).await.unwrap();

    let membership = |room_id| client.get_room(room_id).unwrap().state();
    assert_eq!(membership(stale), RoomState::Left);
    assert_eq!(membership(kept), RoomState::Joined);
    assert_eq!(membership(rejoined), RoomState::Joined);
    assert_eq!(membership(accepted), RoomState::Joined);
    assert_eq!(membership(pending), RoomState::Invited);
}

#[tokio::test]
async fn a_room_joined_by_sync_while_the_snapshot_was_out_stays_joined() {
    let (server, client) = server_and_client().await;
    let fresh = room_id!("!fresh:example.org");
    get(&server, "/_matrix/client/v3/joined_rooms")
        .with(
            ResponseTemplate::new(200)
                .set_delay(Duration::from_millis(300))
                .set_body_json(json!({"joined_rooms": []})),
        )
        .await;

    let reconcile = crate::rooms::reconcile_memberships(&client);
    let sync = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder.add_joined_room(JoinedRoomBuilder::new(fresh));
            })
            .await;
    };
    let (reconciled, ()) = tokio::join!(reconcile, sync);
    reconciled.unwrap();

    assert_eq!(client.get_room(fresh).unwrap().state(), RoomState::Joined);
}

#[tokio::test]
async fn our_own_membership_is_fetched_for_small_rooms_that_lack_it() {
    let (server, client) = server_and_client().await;
    let own = client.user_id().unwrap().to_owned();
    let direct = room_id!("!direct:example.org");
    let large = room_id!("!large:example.org");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder
                .add_joined_room(JoinedRoomBuilder::new(direct).set_joined_members_count(2))
                .add_joined_room(JoinedRoomBuilder::new(large).set_joined_members_count(500));
        })
        .await;
    let member: Raw<AnyStateEvent> = EventFactory::new()
        .room(direct)
        .event(RoomMemberEventContent::new(MembershipState::Join))
        .sender(&own)
        .state_key(own.as_str())
        .into_raw();
    get(
        &server,
        format!("/_matrix/client/v3/rooms/{direct}/members"),
    )
    .once()
    .json(json!({ "chunk": [member] }))
    .await;
    get(&server, format!("/_matrix/client/v3/rooms/{large}/members"))
        .times(0)
        .json(json!({ "chunk": [] }))
        .await;

    crate::rooms::fill_own_members(&client).await.unwrap();
    crate::rooms::fill_own_members(&client).await.unwrap();

    let room = client.get_room(direct).unwrap();
    assert!(room.get_member_no_sync(&own).await.unwrap().is_some());
}

const DOWNLOAD: &str = "/_matrix/client/v1/media/download";
const THUMBNAIL: &str = "/_matrix/client/v1/media/thumbnail";

async fn media_server() -> (MatrixMockServer, Client) {
    let server = MatrixMockServer::new().await;
    let client = server
        .client_builder()
        .server_versions(vec![MatrixVersion::V1_11])
        .build()
        .await;
    (server, client)
}

async fn serve_media(server: &MatrixMockServer, id: &str, bytes: impl Into<Vec<u8>>) {
    get(server, format!("{DOWNLOAD}/{id}"))
        .once()
        .with(ResponseTemplate::new(200).set_body_bytes(bytes))
        .await;
}

async fn original(session: &SignedIn, source: impl Into<String>) -> Result<Vec<u8>, RpcError> {
    session.fetch_media(source.into(), 0, 0, false).await
}

fn encrypted_media(uri: &str, plaintext: Vec<u8>) -> (String, Vec<u8>) {
    let mut plaintext = Cursor::new(plaintext);
    let mut encryptor = AttachmentEncryptor::new(&mut plaintext);
    let mut ciphertext = Vec::new();
    encryptor.read_to_end(&mut ciphertext).unwrap();
    let keys = encryptor.finish();
    let file = EncryptedFile::new(uri.into(), keys.encryption_info, keys.hashes);
    let source = MediaSource::Encrypted(Box::new(file));
    (serde_json::to_string(&source).unwrap(), ciphertext)
}

#[tokio::test]
async fn an_original_streams_with_progress_and_is_cached() {
    let (server, client) = media_server().await;
    let bytes = vec![7_u8; 256 * 1024];
    serve_media(&server, "example.org/original", bytes.clone()).await;
    let (core, mut events) = signed_in_core(&server, client).await;
    let session = core.signed_in().unwrap();
    let uri = "mxc://example.org/original";

    for _ in 0..2 {
        assert_eq!(original(&session, uri).await.unwrap(), bytes);
    }

    let mut last = None;
    while let Ok(event) = events.try_recv() {
        if let CoreEvent::MediaProgress {
            source,
            current,
            total,
        } = event
        {
            assert_eq!(source, uri);
            last = Some((current, total));
        }
    }
    let length = u64::try_from(bytes.len()).unwrap();
    assert_eq!(last, Some((length, length)));
}

#[tokio::test]
async fn an_encrypted_thumbnail_downloads_the_original() {
    let (server, client) = media_server().await;
    let plaintext = vec![3_u8; 64 * 1024];
    let (source, ciphertext) = encrypted_media("mxc://example.org/sealed", plaintext.clone());
    serve_media(&server, "example.org/sealed", ciphertext).await;
    get(&server, format!("{THUMBNAIL}/example.org/sealed"))
        .times(0)
        .with(ResponseTemplate::new(404))
        .await;
    let session = session_for(&server, client).await;

    let thumbnail = session.fetch_media(source.clone(), 800, 600, false).await;
    assert_eq!(thumbnail.unwrap(), plaintext);
    assert_eq!(original(&session, source).await.unwrap(), plaintext);
}

#[tokio::test]
async fn corrupt_encrypted_media_is_rejected_before_returning_plaintext() {
    let (server, client) = media_server().await;
    let (source, mut ciphertext) =
        encrypted_media("mxc://example.org/corrupt", b"room key bundle".to_vec());
    ciphertext[0] ^= 1;
    serve_media(&server, "example.org/corrupt", ciphertext).await;
    let session = session_for(&server, client).await;

    let reason = refusal(original(&session, source).await);
    assert!(matches!(reason, RpcCode::Unavailable), "{reason:?}");
}

type Download = tokio::task::JoinHandle<Result<Vec<u8>, RpcError>>;

async fn stall_downloads(
    server: &MatrixMockServer,
    session: &SignedIn,
    name: &str,
    count: usize,
    expected: usize,
    background: bool,
) -> Vec<Download> {
    let downloads = (0..count)
        .map(|index| {
            let session = session.clone();
            let source = format!("mxc://example.org/{name}-{index}");
            tokio::spawn(async move { session.fetch_media(source, 0, 0, background).await })
        })
        .collect();
    let started = async || {
        let requests = requests(server).await;
        let asked = |request: &&Request| request.url.path().contains(&format!("/{name}-"));
        requests.iter().filter(asked).count()
    };
    timeout(Duration::from_secs(2), async {
        while started().await != expected {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    downloads
}

async fn cancel(downloads: Vec<Download>) {
    for download in &downloads {
        download.abort();
    }
    for download in downloads {
        let _ = download.await;
    }
}

#[tokio::test]
async fn cached_sticker_reads_bypass_six_stalled_downloads() {
    let server = MatrixMockServer::new().await;
    let store = tempfile::tempdir().unwrap();
    let client = server
        .client_builder()
        .server_versions(vec![MatrixVersion::V1_11])
        .on_builder(|builder| builder.sqlite_store(store.path(), None))
        .build()
        .await;
    let bytes = vec![7_u8; 32];
    serve_media(&server, "example.org/cached-sticker", bytes.clone()).await;
    get_match(&server, format!(r"^{DOWNLOAD}/example\.org/stalled-"))
        .times(MAX_MEDIA_DOWNLOADS as u64)
        .with(
            ResponseTemplate::new(200)
                .set_body_bytes(vec![1_u8])
                .set_delay(Duration::from_secs(60)),
        )
        .await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();
    let source = "mxc://example.org/cached-sticker";
    assert_eq!(original(&session, source).await.unwrap(), bytes);

    let (count, expected) = (MAX_MEDIA_DOWNLOADS + 1, MAX_MEDIA_DOWNLOADS);
    let downloads = stall_downloads(&server, &session, "stalled", count, expected, false).await;
    assert_eq!(core.media_downloads.available_permits(), 0);
    let cached = timeout(
        Duration::from_secs(1),
        session.fetch_media(source.to_owned(), 144, 144, false),
    )
    .await;

    cancel(downloads).await;
    assert_eq!(
        core.media_downloads.available_permits(),
        MAX_MEDIA_DOWNLOADS
    );
    assert_eq!(cached.unwrap().unwrap(), bytes);
}

#[tokio::test]
async fn a_reaction_sound_stops_downloading_past_its_size_limit() {
    let (server, client) = media_server().await;
    for (name, size) in [("horn", 1_000_000), ("huge", 1_000_001)] {
        serve_media(&server, &format!("example.org/{name}"), vec![7_u8; size]).await;
    }
    let session = session_for(&server, client.clone()).await;

    let sound = session
        .call_reaction_sound("mxc://example.org/horn".to_owned())
        .await
        .unwrap();
    let decoded = base64::engine::general_purpose::STANDARD.decode(sound);
    assert_eq!(decoded.unwrap(), vec![7_u8; 1_000_000]);

    let huge = "mxc://example.org/huge";
    session
        .call_reaction_sound(huge.to_owned())
        .await
        .unwrap_err();
    let request = MediaRequestParameters {
        source: MediaSource::Plain(huge.into()),
        format: MediaFormat::File,
    };
    let media = client.media_store().lock().await.unwrap();
    assert_eq!(media.get_media_content(&request).await.unwrap(), None);
}

#[tokio::test]
async fn bulk_original_downloads_leave_all_preview_slots_available() {
    let (server, client) = media_server().await;
    get_match(&server, format!(r"^{DOWNLOAD}/example\.org/export-"))
        .times(4)
        .with(ResponseTemplate::new(200).set_delay(Duration::from_secs(60)))
        .await;
    let thumbnail = vec![2_u8; 8];
    get(&server, format!("{THUMBNAIL}/example.org/visible"))
        .once()
        .with(ResponseTemplate::new(200).set_body_bytes(thumbnail.clone()))
        .await;
    let core = core_for(&server, client).await;
    let session = core.signed_in().unwrap();

    let downloads = stall_downloads(&server, &session, "export", 4, 4, true).await;
    let slots = core.media_downloads.available_permits();
    let visible = timeout(
        Duration::from_secs(1),
        session.fetch_media("mxc://example.org/visible".to_owned(), 144, 144, false),
    )
    .await;

    cancel(downloads).await;
    assert_eq!(slots, MAX_MEDIA_DOWNLOADS);
    assert_eq!(visible.unwrap().unwrap(), thumbnail);
}

#[tokio::test]
async fn a_transient_download_failure_is_retried() {
    let (server, client) = media_server().await;
    let bytes = vec![7_u8; 32];
    let blip = format!("{DOWNLOAD}/example.org/blip");
    Mock::given(method("GET"))
        .and(path(&blip))
        .respond_with(refused(502, "M_UNKNOWN"))
        .with_priority(1)
        .up_to_n_times(1)
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("GET"))
        .and(path(&blip))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(bytes.clone()))
        .with_priority(2)
        .expect(1)
        .mount(server.server())
        .await;
    let session = session_for(&server, client).await;

    let fetched = original(&session, "mxc://example.org/blip").await;
    assert_eq!(fetched.unwrap(), bytes);
}

#[tokio::test]
async fn a_refused_authenticated_download_falls_back_to_the_legacy_endpoint() {
    let (server, client) = media_server().await;
    let bytes = vec![7_u8; 32];
    get(&server, format!("{DOWNLOAD}/example.org/legacy-only"))
        .once()
        .with(ResponseTemplate::new(404))
        .await;
    get(
        &server,
        "/_matrix/media/v3/download/example.org/legacy-only",
    )
    .once()
    .with(ResponseTemplate::new(200).set_body_bytes(bytes.clone()))
    .await;
    let session = session_for(&server, client).await;

    let fetched = original(&session, "mxc://example.org/legacy-only").await;
    assert_eq!(fetched.unwrap(), bytes);
}

#[tokio::test]
async fn a_server_whose_media_keeps_failing_is_refused_without_a_request() {
    let (server, client) = media_server().await;
    for endpoint in [THUMBNAIL, DOWNLOAD] {
        get_match(&server, format!(r"^{endpoint}/dead\.example/"))
            .times(3)
            .refuse(400, "M_UNKNOWN")
            .await;
    }
    let session = session_for(&server, client).await;
    let thumbnail = async |id: &str| {
        let source = format!("mxc://dead.example/{id}");
        refusal(session.fetch_media(source, 64, 64, false).await)
    };

    for id in ["one", "two", "three"] {
        assert!(matches!(thumbnail(id).await, RpcCode::Unavailable));
    }

    assert!(matches!(
        thumbnail("four").await,
        RpcCode::MediaServerUnavailable { retry_after_ms } if retry_after_ms > 0
    ));
}

#[tokio::test]
async fn a_refused_server_still_serves_what_is_cached() {
    let (server, client) = media_server().await;
    let bytes = vec![7_u8; 32];
    serve_media(&server, "dead.example/kept", bytes.clone()).await;
    get_match(&server, format!(r"^{DOWNLOAD}/dead\.example/gone"))
        .times(9)
        .refuse(502, "M_UNKNOWN")
        .await;
    let session = session_for(&server, client).await;
    let kept = "mxc://dead.example/kept";

    original(&session, kept).await.unwrap();
    for id in ["gone1", "gone2", "gone3"] {
        original(&session, format!("mxc://dead.example/{id}"))
            .await
            .unwrap_err();
    }

    assert_eq!(original(&session, kept).await.unwrap(), bytes);
}

#[tokio::test]
async fn forbidden_media_never_opens_the_circuit() {
    let (server, client) = media_server().await;
    get_match(&server, format!(r"^{DOWNLOAD}/policy\.example/"))
        .times(4)
        .refuse(403, "M_UNKNOWN")
        .await;
    let session = session_for(&server, client).await;

    for id in ["a", "b", "c", "d"] {
        let reason = refusal(original(&session, format!("mxc://policy.example/{id}")).await);
        assert!(matches!(reason, RpcCode::Unavailable), "{reason:?}");
    }
}

#[tokio::test]
async fn missing_media_never_opens_the_circuit() {
    let (server, client) = media_server().await;
    serve_media(&server, "gone.example/ok", vec![1_u8; 16]).await;
    get_match(&server, format!(r"^{DOWNLOAD}/gone\.example/"))
        .times(4)
        .refuse(404, "M_UNKNOWN")
        .await;
    let session = session_for(&server, client).await;

    for id in ["a", "b", "c", "d"] {
        let reason = refusal(original(&session, format!("mxc://gone.example/{id}")).await);
        assert!(matches!(reason, RpcCode::MediaNotFound), "{reason:?}");
    }
    original(&session, "mxc://gone.example/ok").await.unwrap();
}

#[tokio::test]
async fn forgotten_media_is_fetched_again() {
    let (server, client) = media_server().await;
    get(&server, format!("{DOWNLOAD}/example.org/forgotten"))
        .times(2)
        .with(ResponseTemplate::new(200).set_body_bytes(vec![1_u8; 16]))
        .await;
    let session = session_for(&server, client).await;
    let source = "mxc://example.org/forgotten";

    original(&session, source).await.unwrap();
    original(&session, source).await.unwrap();
    session.forget_media(source.to_owned()).await.unwrap();
    original(&session, source).await.unwrap();
}

async fn space_child_writes<C: Handler>(child: Option<Value>, mut command: Value) -> Vec<Value> {
    let (server, client) = server_and_client().await;
    let mut space = JoinedRoomBuilder::new(room_id!("!space:example.org"));
    if let Some(content) = child {
        let edge = state(ALICE, "m.space.child", "!child:example.org", content);
        space = space.add_state_event(edge);
    }
    server.sync_room(&client, space).await;
    server
        .sync_joined_room(&client, room_id!("!child:example.org"))
        .await;
    put_match(
        &server,
        r"^/_matrix/client/v3/rooms/[^/]+/state/m\.space\.child/",
    )
    .json(json!({"event_id": "$written"}))
    .await;
    let core = core_for(&server, client).await;
    command["space_id"] = json!("!space:example.org");
    command["room_id"] = json!("!child:example.org");

    let command: C = serde_json::from_value(command).unwrap();
    core.run(command).await.unwrap();

    let requests = requests(&server).await;
    requests
        .iter()
        .filter(|request| request.method.as_str() == "PUT")
        .map(|request| request.body_json().unwrap())
        .collect()
}

#[tokio::test]
async fn adding_a_listed_child_keeps_its_edge() {
    let listed = json!({"via": ["other.org"], "order": "b", "suggested": true});
    let writes = space_child_writes::<AddParams>(Some(listed), json!({})).await;

    assert!(writes.is_empty(), "rewrote the edge: {writes:?}");
}

#[tokio::test]
async fn adding_a_new_child_routes_through_our_server() {
    let writes = space_child_writes::<AddParams>(None, json!({})).await;

    assert_eq!(writes, [json!({"via": ["localhost"]})]);
}

#[tokio::test]
async fn suggesting_a_child_keeps_its_via_and_order() {
    let listed = json!({"via": ["other.org"], "order": "b"});
    let suggest = json!({"suggested": true});
    let writes = space_child_writes::<SetChildSuggestedParams>(Some(listed), suggest).await;

    assert_eq!(
        writes,
        [json!({"via": ["other.org"], "order": "b", "suggested": true})]
    );
}

#[tokio::test]
async fn suggesting_a_parent_claim_creates_the_child_edge() {
    let suggest = json!({"suggested": true, "via": ["other.org"]});
    let writes = space_child_writes::<SetChildSuggestedParams>(None, suggest).await;

    assert_eq!(writes, [json!({"via": ["other.org"], "suggested": true})]);
}

#[tokio::test]
async fn reordering_a_child_keeps_its_via_and_suggestion() {
    let listed = json!({"via": ["other.org"], "order": "b", "suggested": true});
    let reorder = json!({"order": "a"});
    let writes = space_child_writes::<SetChildOrderParams>(Some(listed), reorder).await;

    assert_eq!(
        writes,
        [json!({"via": ["other.org"], "order": "a", "suggested": true})]
    );
}

#[tokio::test]
async fn forgetting_an_invalid_uri_is_refused() {
    let (server, client) = server_and_client().await;
    let session = session_for(&server, client).await;

    let reason = refusal(session.forget_media("not-a-uri".to_owned()).await);
    assert!(matches!(reason, RpcCode::InvalidMedia), "{reason:?}");
}

async fn sync_secret_storage_key(
    server: &MatrixMockServer,
    client: &Client,
    key: &SecretStorageKey,
) {
    let key_id = key.key_id();
    let default = json!({"type": "m.secret_storage.default_key", "content": {"key": key_id}});
    let key = json!({
        "type": format!("m.secret_storage.key.{key_id}"), "content": key.event_content(),
    });
    server
        .mock_sync()
        .ok_and_run(client, |builder| {
            builder
                .add_custom_global_account_data(default)
                .add_custom_global_account_data(key);
        })
        .await;
}

#[rstest]
#[case::passphrase(SecretStorageKey::new_from_passphrase("correct horse"), true)]
#[case::key_only(SecretStorageKey::new(), false)]
#[tokio::test]
async fn encryption_status_reports_a_passphrase_on_the_default_key(
    #[case] key: SecretStorageKey,
    #[case] passphrase: bool,
) {
    let (server, client) = server_and_client().await;
    sync_secret_storage_key(&server, &client, &key).await;

    let status = crate::verification::encryption_status(&client).await;

    assert_eq!(status.recovery_passphrase, passphrase);
}

async fn serve_recovery_key(server: &MatrixMockServer, client: &Client, key: &SecretStorageKey) {
    let user_id = client.user_id().unwrap();
    server
        .mock_get_default_secret_storage_key()
        .ok(user_id, key.key_id())
        .mount()
        .await;
    server
        .mock_get_secret_storage_key()
        .ok(user_id, key.event_content())
        .mount()
        .await;
}

#[tokio::test]
async fn recover_identity_accepts_the_passphrase_as_well_as_the_key() {
    let (server, client) = server_and_client().await;
    let key = SecretStorageKey::new_from_passphrase("correct horse");
    serve_recovery_key(&server, &client, &key).await;
    let core = core_for(&server, client).await;
    let recover = async |recovery_key: String| {
        refusal(core.run(RecoverIdentityParams { recovery_key }).await)
    };

    let wrong = recover("wrong horse".to_owned()).await;
    assert!(matches!(wrong, RpcCode::Denied), "{wrong:?}");
    for right in ["correct horse".to_owned(), key.to_base58()] {
        let reason = recover(right).await;
        assert!(matches!(reason, RpcCode::KeyStorageOutOfSync), "{reason:?}");
    }
}

async fn identity_reset_core() -> (MatrixMockServer, Client, Arc<Core>) {
    let (server, client) = server_and_client().await;
    get_match(&server, r"/room_keys/version$")
        .refuse(404, "M_NOT_FOUND")
        .await;
    post_match(&server, r"/room_keys/version$")
        .json(json!({"version": "1"}))
        .await;
    put_match(&server, r"/room_keys/keys$")
        .json(json!({"etag": "1", "count": 0}))
        .await;
    get_match(&server, r"/account_data/")
        .refuse(404, "M_NOT_FOUND")
        .await;
    put_match(&server, r"/account_data/").json(json!({})).await;
    server.mock_upload_keys().ok().mount().await;
    server.mock_query_keys().ok().mount().await;
    server
        .mock_upload_cross_signing_signatures()
        .ok()
        .mount()
        .await;
    let core = core_for(&server, client.clone()).await;
    (server, client, core)
}

async fn continue_reset(core: &Arc<Core>, password: Option<&str>) -> Result<String, RpcError> {
    let password = password.map(Into::into);
    core.run(ContinueIdentityResetParams { password }).await
}

#[tokio::test]
async fn an_identity_reset_without_authentication_returns_the_new_key() {
    let (server, _client, core) = identity_reset_core().await;
    server.mock_upload_cross_signing_keys().ok().mount().await;

    let Ok(IdentityResetStep::Done { recovery_key }) = core.run(ResetIdentityParams {}).await
    else {
        panic!("the reset needed no authentication")
    };
    assert_ne!(recovery_key, "");
}

#[tokio::test]
async fn an_identity_reset_retries_a_wrong_password_and_returns_the_new_key() {
    let (server, client, core) = identity_reset_core().await;
    let user_id = client.user_id().unwrap().to_owned();
    let password = |secret: &str| {
        let user = UserIdentifier::Matrix(user_id.clone().into());
        let mut auth = Password::new(user, secret.into());
        auth.session = Some("oFIJVvtEOCKmRUTYKTYIIPHL".into());
        AuthData::Password(auth)
    };
    server
        .mock_upload_cross_signing_keys()
        .expect_uiaa_auth_data(&password("hunter2"))
        .ok()
        .with_priority(1)
        .expect(1)
        .mount()
        .await;
    server
        .mock_upload_cross_signing_keys()
        .expect_uiaa_auth_data(&password("wrong"))
        .uiaa_invalid_password()
        .with_priority(2)
        .expect(1)
        .mount()
        .await;
    let password_wanted = json!({
        "flows": [{"stages": ["m.login.password"]}],
        "params": {}, "session": "oFIJVvtEOCKmRUTYKTYIIPHL"
    });
    server
        .mock_upload_cross_signing_keys()
        .respond_with_code_and_json(401, password_wanted)
        .with_priority(3)
        .expect(1)
        .mount()
        .await;

    assert!(matches!(
        core.run(ResetIdentityParams {}).await,
        Ok(IdentityResetStep::Password)
    ));
    let reason = refusal(continue_reset(&core, Some("wrong")).await);
    assert!(matches!(reason, RpcCode::Denied), "{reason:?}");
    let Ok(recovery_key) = continue_reset(&core, Some("hunter2")).await else {
        panic!("the right password completes the reset")
    };
    assert_ne!(recovery_key, "");
    let reason = refusal(continue_reset(&core, None).await);
    assert!(matches!(reason, RpcCode::Unavailable), "{reason:?}");
}

#[tokio::test]
async fn a_cancelled_oauth_identity_reset_hands_back_no_key() {
    let (server, _client, core) = identity_reset_core().await;
    server
        .mock_upload_cross_signing_keys()
        .uiaa_unstable_oauth()
        .mount()
        .await;

    let Ok(IdentityResetStep::Approve { url }) = core.run(ResetIdentityParams {}).await else {
        panic!("an OAuth account is sent to approve the reset")
    };
    assert!(url.contains("org.matrix.cross_signing_reset"));

    let (waiting, ()) = tokio::join!(continue_reset(&core, None), async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        core.run(CancelIdentityResetParams {}).await.unwrap();
    });
    assert!(matches!(refusal(waiting), RpcCode::Unavailable));
}

#[tokio::test]
async fn an_approved_oauth_identity_reset_completes_its_session() {
    let (server, _client, core) = identity_reset_core().await;
    Mock::given(method("POST"))
        .and(path_regex(r"/keys/device_signing/upload$"))
        .and(body_partial_json(
            json!({"auth": {"type": "m.oauth", "session": "approved"}}),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .with_priority(1)
        .expect(1)
        .mount(server.server())
        .await;
    Mock::given(method("POST"))
        .and(path_regex(r"/keys/device_signing/upload$"))
        .respond_with(ResponseTemplate::new(401).set_body_json(json!({
            "session": "approved",
            "flows": [{"stages": ["m.oauth"]}],
            "params": {"m.oauth": {"url": "https://auth.example.org/approve"}},
        })))
        .with_priority(2)
        .mount(server.server())
        .await;

    let Ok(IdentityResetStep::Approve { url }) = core.run(ResetIdentityParams {}).await else {
        panic!("an OAuth account is sent to approve the reset")
    };
    assert_eq!(url, "https://auth.example.org/approve");

    let Ok(recovery_key) = continue_reset(&core, None).await else {
        panic!("the approved session completes the reset")
    };
    assert_ne!(recovery_key, "");
}

#[tokio::test]
async fn profile_updates_send_the_chosen_msc4466_propagation() {
    const PROPAGATE_TO: &str = "computer.gingershaped.msc4466.propagate_to";
    let features = json!({"computer.gingershaped.msc4466": true});
    let (server, client) = server_with_features("v1.13", features).await;
    put_match(&server, "/profile/[^/]+/displayname$")
        .and(query_param(PROPAGATE_TO, "none"))
        .once()
        .json(json!({}))
        .await;
    put_match(&server, "/profile/[^/]+/avatar_url$")
        .and(query_param(PROPAGATE_TO, "unchanged"))
        .once()
        .json(json!({}))
        .await;
    put_match(&server, "/profile/[^/]+/displayname$")
        .and(query_param_is_missing(PROPAGATE_TO))
        .once()
        .json(json!({}))
        .await;
    let core = core_for(&server, client).await;

    core.run(account::SetDisplayNameParams {
        name: Some("Quiet".to_owned()),
        propagate_to: ProfilePropagationView::None,
    })
    .await
    .unwrap();
    core.run(account::SetAvatarUrlParams {
        url: Some("mxc://example.org/avatar".to_owned()),
        propagate_to: ProfilePropagationView::Unchanged,
    })
    .await
    .unwrap();
    core.run(account::SetDisplayNameParams {
        name: Some("Loud".to_owned()),
        propagate_to: ProfilePropagationView::All,
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn account_data_types_survive_a_restart_and_include_stored_known_types() {
    let (server, client) = server_and_client().await;
    sync_account_data(&server, &client, "m.direct", json!({})).await;

    let before = session_for(&server, client.clone()).await;
    before
        .remember_account_data_type("org.example.custom")
        .await;

    let after = core_for(&server, client).await;
    let event_types = after.run(account::DataTypesParams {}).await.unwrap();
    for expected in ["m.direct", "org.example.custom"] {
        assert!(event_types.iter().any(|event_type| event_type == expected));
    }
}

#[tokio::test]
async fn recovery_adopts_an_account_data_key_that_seals_our_documents() {
    const DRAFTS: &str = "moe.sable.next.drafts";
    let seal = |event_type: &str, content: &Value| account::SetSealedDataParams {
        event_type: event_type.to_owned(),
        content: content.clone(),
    };
    let account_data = |kind: &str| format!(r"/account_data/{}$", regex_lite::escape(kind));

    let (server, client) = server_and_client().await;
    let key = SecretStorageKey::new();
    serve_recovery_key(&server, &client, &key).await;
    get_match(&server, account_data(ADK_SECRET))
        .refuse(404, "M_NOT_FOUND")
        .await;
    put_match(&server, r"/account_data/").json(json!({})).await;
    let core = core_for(&server, client.clone()).await;
    let session = core.signed_in().unwrap();

    let reason = refusal(core.run(seal("m.push_rules", &json!({}))).await);
    assert!(matches!(reason, RpcCode::Unsupported), "{reason:?}");

    session.adopt_account_data_key(&key.to_base58()).await;

    assert!(cached_key(&client).await.is_some());
    let stored = last_body(&server, "PUT", ADK_SECRET).await;
    assert!(stored["encrypted"][key.key_id()]["ciphertext"].is_string());

    let draft = json!({"v": 1, "drafts": {"!room:example.org": "unsent"}});
    core.run(seal(DRAFTS, &draft)).await.unwrap();
    let sealed = last_body(&server, "PUT", DRAFTS).await;
    assert!(is_sealed(&sealed));
    assert!(!sealed.to_string().contains("unsent"));

    get_match(&server, account_data(DRAFTS)).json(sealed).await;
    let event_type = DRAFTS.to_owned();
    let Ok(document) = core.run(account::SealedDataParams { event_type }).await else {
        panic!("the sealed drafts could not be read");
    };

    assert_eq!(document.state, SealStateView::Sealed);
    assert_eq!(document.content, Some(draft));
    assert!(document.can_seal);
}

#[tokio::test]
async fn a_sealed_document_cannot_be_downgraded_to_plaintext() {
    const DRAFTS: &str = "moe.sable.next.drafts";
    let (server, client) = server_and_client().await;
    let stored = StoredAccountData::default();
    Mock::given(path_regex(format!(
        r"/account_data/{}$",
        regex_lite::escape(DRAFTS)
    )))
    .respond_with(stored.clone())
    .mount(&server)
    .await;
    let core = core_for(&server, client.clone()).await;
    let session = core.signed_in().unwrap();
    let plain = json!({"v": 1, "drafts": {"!room:example.org": "from the server"}});
    *stored.0.lock() = Some(plain.clone());

    let key = AccountDataKey::generate().unwrap();
    cache_key(&client, &key).await;
    let migrating = session.sealed_account_data(DRAFTS).await.unwrap();
    assert_eq!(migrating.state, SealStateView::Plain);
    assert_eq!(migrating.content, Some(plain.clone()));

    let own = json!({"v": 1, "drafts": {"!room:example.org": "mine"}});
    session.set_sealed_account_data(DRAFTS, &own).await.unwrap();
    assert!(is_sealed(stored.0.lock().as_ref().unwrap()));

    *stored.0.lock() = Some(plain.clone());
    let downgraded = session.sealed_account_data(DRAFTS).await.unwrap();
    assert_eq!(downgraded.state, SealStateView::Sealed);
    assert_eq!(downgraded.content, None);

    client
        .state_store()
        .remove_custom_value(b"sable.msc4483.account_data_key")
        .await
        .unwrap();
    let keyless = session.sealed_account_data(DRAFTS).await.unwrap();
    assert_eq!(keyless.state, SealStateView::Locked);
    let reason = refusal(session.set_sealed_account_data(DRAFTS, &own).await);
    assert!(matches!(reason, RpcCode::DocumentLocked), "{reason:?}");
    assert_eq!(*stored.0.lock(), Some(plain));
}

#[tokio::test]
async fn a_plain_stable_override_never_replaces_sealed_ones() {
    const STABLE: &str = "m.profile_overrides";
    const UNSTABLE: &str = "org.matrix.msc4529.profile_overrides";
    const ALICE: &str = "@alice:example.org";
    let (server, client) = server_and_client().await;
    let [stable, unstable] = [StoredAccountData::default(), StoredAccountData::default()];
    for (event_type, stored) in [(STABLE, &stable), (UNSTABLE, &unstable)] {
        Mock::given(path_regex(format!(
            "/account_data/{}$",
            regex_lite::escape(event_type)
        )))
        .respond_with(stored.clone())
        .mount(&server)
        .await;
    }
    let core = core_for(&server, client.clone()).await;
    let session = core.signed_in().unwrap();
    let key = AccountDataKey::generate().unwrap();
    cache_key(&client, &key).await;
    let named = |name: &str| json!({ALICE: {"displayname": name}});
    let shown = async || {
        let view = session.profile_overrides().await.unwrap();
        let entries = view.overrides.into_iter();
        let text: Vec<_> = entries.map(|entry| entry.display_name).collect();
        (view.protection, text)
    };
    let set = |name: &str| OverrideTextView::Set {
        value: name.to_owned(),
    };

    *stable.0.lock() = Some(named("Plain"));
    assert_eq!(shown().await, (SealStateView::Plain, vec![set("Plain")]));

    *unstable.0.lock() = Some(key.seal(UNSTABLE, &named("Mum")).unwrap());
    assert_eq!(shown().await, (SealStateView::Sealed, vec![set("Mum")]));

    *unstable.0.lock() = None;
    assert_eq!(shown().await, (SealStateView::Sealed, vec![]));

    *stable.0.lock() = Some(key.seal(STABLE, &named("Aunt")).unwrap());
    assert_eq!(shown().await, (SealStateView::Sealed, vec![set("Aunt")]));

    session
        .set_profile_override(&account::SetProfileOverrideParams {
            user_id: ALICE.try_into().unwrap(),
            display_name: FieldEdit::Set {
                value: "Sister".to_owned(),
            },
            avatar: account::AvatarEditView::Keep,
            color: FieldEdit::Keep,
        })
        .await
        .unwrap();
    let written = stable.0.lock().clone().unwrap();
    assert_eq!(key.open(STABLE, &written), Some(named("Sister")));
    assert_eq!(*unstable.0.lock(), None);
}

/// An account-data event the server stores, served back slowly enough that two
/// unguarded read-modify-writes would both read the empty document.
#[derive(Clone, Default)]
struct StoredAccountData(Arc<Mutex<Option<Value>>>);

impl Respond for StoredAccountData {
    fn respond(&self, request: &Request) -> ResponseTemplate {
        let mut stored = self.0.lock();
        if request.method == wiremock::http::Method::PUT {
            *stored = request.body_json().ok();
            return ResponseTemplate::new(200).set_body_json(json!({}));
        }
        let answer = stored.as_ref().map_or_else(
            || refused(404, "M_NOT_FOUND"),
            |content| ResponseTemplate::new(200).set_body_json(content),
        );
        answer.set_delay(Duration::from_millis(50))
    }
}

#[tokio::test]
async fn invites_dismissed_at_once_are_all_kept() {
    let (server, client) = server_and_client().await;
    let stored = StoredAccountData::default();
    Mock::given(path_regex(r"/account_data/moe\.sable\.dismissed_invites$"))
        .respond_with(stored.clone())
        .mount(server.server())
        .await;
    let core = core_for(&server, client).await;

    let dismiss = |room_id: &'static str| {
        core.run(account::SetInviteDismissedParams {
            room_id: room_id.try_into().expect("a room id"),
            dismissed: true,
        })
    };
    let (first, second) = tokio::join!(
        dismiss("!first:example.org"),
        dismiss("!second:example.org")
    );
    assert!(first.is_ok() && second.is_ok());

    let kept = stored.0.lock().clone();
    assert_eq!(
        kept,
        Some(json!({"roomIds": ["!first:example.org", "!second:example.org"]}))
    );
}

#[tokio::test]
async fn a_sidebar_naming_something_that_is_not_a_room_is_refused() {
    let (server, client) = server_and_client().await;
    let core = core_for(&server, client).await;
    let folder = SidebarItemView::Folder {
        id: "folder".to_owned(),
        name: None,
        icon: None,
        content: vec!["not a room".to_owned()],
    };

    let items = vec![folder];
    let reason = refusal(core.run(SetSidebarParams { items }).await);

    assert!(matches!(reason, RpcCode::UnknownRoom), "{reason:?}");
}

#[rstest]
#[case::all(
    json!({
        "org.matrix.simplified_msc3575": true,
        "org.matrix.msc4140.stable": true,
        "org.matrix.msc4354": true,
        "computer.gingershaped.msc4466": true,
        "fi.mau.msc2815": true,
    }),
    ServerSupportView {
        sliding_sync: true,
        delayed_events: true,
        sticky_events: true,
        profile_propagation: true,
        unredacted_events: true,
    }
)]
#[case::delayed_events_only(
    json!({
        "org.matrix.simplified_msc3575": false,
        "org.matrix.msc4140": true,
        "org.matrix.msc4354": false,
    }),
    ServerSupportView {
        sliding_sync: false,
        delayed_events: true,
        sticky_events: false,
        profile_propagation: false,
        unredacted_events: false,
    }
)]
#[tokio::test]
async fn server_support_follows_the_feature_gates(
    #[case] features: Value,
    #[case] expected: ServerSupportView,
) {
    let (server, client) = server_with_features("v1.19", features).await;
    let core = core_for(&server, client).await;

    let Ok(support) = core.run(session::ServerSupportParams {}).await else {
        panic!("server support failed");
    };

    assert_eq!(support, expected);
}

#[rstest]
#[case::enabled(json!({"org.matrix.msc4108": true}), true)]
#[case::disabled(json!({"org.matrix.msc4108": false}), false)]
#[case::unknown(json!({}), false)]
#[tokio::test]
async fn qr_grant_needs_a_rendezvous_server(#[case] features: Value, #[case] supported: bool) {
    let (server, client) = server_with_features("v1.19", features).await;
    let core = core_for(&server, client).await;

    let answer = core.run(session::QrGrantSupportedParams {}).await;

    assert_eq!(answer.ok(), Some(supported));
}

async fn moderated_room(ban: Value) -> (MatrixMockServer, Arc<Core>) {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!moderated:example.org");
    let spammer = user_id!("@spam:example.org");
    let factory = EventFactory::new().room(room_id).sender(spammer);
    let joined = factory.member(spammer).server_ts(5);
    let room = JoinedRoomBuilder::new(room_id).add_state_event(joined);
    server.sync_room(&client, room).await;
    post_match(&server, r"^/_matrix/client/v3/rooms/.*/ban$")
        .and(body_partial_json(ban))
        .once()
        .json(json!({}))
        .await;
    let core = core_for(&server, client).await;
    (server, core)
}

async fn ban_and_redact(core: &Arc<Core>, reason: Option<&str>) -> Result<u32, RpcError> {
    core.run(members::BanParams {
        room_id: room_id!("!moderated:example.org").to_owned(),
        user_id: owned_user_id!("@spam:example.org"),
        reason: reason.map(ToOwned::to_owned),
        redact_events: true,
    })
    .await
}

const MEMBER_STATE: &str = r"^/_matrix/client/v3/rooms/.*/state/m\.room\.member/.*";

async fn ban_redacting_events(server_kept_flag: bool) {
    let spammer = "@spam:example.org";
    let (server, core) = moderated_room(json!({
        "user_id": spammer, "reason": "spam", "org.matrix.msc4293.redact_events": true,
    }))
    .await;
    get_match(&server, MEMBER_STATE)
        .json(json!({
            "membership": "ban", "reason": "spam",
            "org.matrix.msc4293.redact_events": server_kept_flag,
        }))
        .await;
    let event = |kind: &str, id: &str, sender: &str, content: Value| {
        let mut event = json!({
            "type": kind, "event_id": id, "room_id": "!moderated:example.org",
            "sender": sender, "origin_server_ts": 10,
        });
        event["content"] = content;
        event
    };
    let text = json!({"msgtype": "m.text", "body": "x"});
    let mut join = event(
        "m.room.member",
        "$join",
        spammer,
        json!({"membership": "join"}),
    );
    join["state_key"] = json!(spammer);
    get_match(&server, r"^/_matrix/client/v3/rooms/.*/messages$")
        .times(u64::from(!server_kept_flag))
        .json(json!({"start": "t0", "chunk": [
            event("m.room.message", "$spam", spammer, text.clone()),
            join,
            event("m.room.message", "$other", "@ok:example.org", text),
        ]}))
        .await;
    put_match(&server, r"^/_matrix/client/v3/rooms/.*/redact/[^/]*spam/.*")
        .times(u64::from(!server_kept_flag))
        .json(json!({"event_id": "$r"}))
        .await;

    let banned = ban_and_redact(&core, Some("spam")).await;

    assert!(
        matches!(banned, Ok(count) if count == u32::from(!server_kept_flag)),
        "{banned:?}"
    );
}

#[tokio::test]
async fn a_ban_that_redacts_events_relies_on_a_server_that_kept_the_flag() {
    ban_redacting_events(true).await;
}

#[tokio::test]
async fn a_ban_whose_flag_the_server_dropped_redacts_the_messages_itself() {
    ban_redacting_events(false).await;
}

#[tokio::test]
async fn a_ban_whose_member_state_cannot_be_read_returns_the_error_without_redacting() {
    let (server, core) = moderated_room(json!({})).await;
    get_match(&server, MEMBER_STATE)
        .refuse(403, "M_FORBIDDEN")
        .await;
    get_match(&server, r"^/_matrix/client/v3/rooms/.*/messages$")
        .times(0)
        .json(json!({"start": "t0", "chunk": []}))
        .await;

    let banned = ban_and_redact(&core, None).await;

    assert!(banned.is_err(), "{banned:?}");
}

async fn read_unredacted(answer: ResponseTemplate) -> Result<UnredactedEventView, RpcError> {
    let features = json!({"fi.mau.msc2815": true});
    let (server, client) = server_with_features("v1.19", features).await;
    let room_id = room_id!("!moderated:example.org");
    server.sync_joined_room(&client, room_id).await;
    get_match(&server, r"^/_matrix/client/v3/rooms/.*/event/.*")
        .and(query_param(
            "fi.mau.msc2815.include_unredacted_content",
            "true",
        ))
        .once()
        .with(answer)
        .await;
    let core = core_for(&server, client).await;
    core.run(UnredactedEventParams {
        room_id: room_id.to_owned(),
        event_id: event_id!("$gone").to_owned(),
    })
    .await
}

fn redacted_event(event_type: &str, content: &Value) -> ResponseTemplate {
    ResponseTemplate::new(200).set_body_json(json!({
        "type": event_type,
        "event_id": "$gone",
        "room_id": "!moderated:example.org",
        "sender": "@spammer:example.org",
        "origin_server_ts": 1,
        "content": content,
        "unsigned": {"redacted_because": {"type": "m.room.redaction", "sender": "@mod:example.org"}},
    }))
}

#[tokio::test]
async fn unredacted_event_reads_what_the_server_still_holds() {
    let spam = json!({"msgtype": "m.text", "body": "spam"});
    let Ok(UnredactedEventView::Content { content }) =
        read_unredacted(redacted_event("m.room.message", &spam)).await
    else {
        panic!("the content was not read");
    };
    let TimelineItemContentView::Message { body, .. } = *content else {
        panic!("the content was not read as a message");
    };
    assert_eq!(body, "spam");

    assert!(matches!(
        read_unredacted(redacted_event("m.room.message", &json!({}))).await,
        Ok(UnredactedEventView::NotReceived)
    ));
    let erased = ResponseTemplate::new(404).set_body_json(json!({
        "errcode": "FI.MAU.MSC2815_UNREDACTED_CONTENT_DELETED", "error": "erased",
        "fi.mau.msc2815.content_keep_ms": 604_800_000,
    }));
    assert!(matches!(
        read_unredacted(erased).await,
        Ok(UnredactedEventView::Deleted {
            content_keep_ms: Some(604_800_000)
        })
    ));
    let late = refused(404, "FI.MAU.MSC2815_UNREDACTED_CONTENT_NOT_RECEIVED");
    assert!(matches!(
        read_unredacted(late).await,
        Ok(UnredactedEventView::NotReceived)
    ));
    let reason = refusal(read_unredacted(refused(403, "M_FORBIDDEN")).await);
    assert!(matches!(reason, RpcCode::Denied), "{reason:?}");
}

#[tokio::test]
async fn unredacted_ciphertext_without_a_key_is_undecryptable() {
    let ciphertext = json!({
        "algorithm": "m.megolm.v1.aes-sha2", "ciphertext": "AwgAEnAC", "device_id": "DEVICE",
        "sender_key": "AAAA", "session_id": "SESSION",
    });
    assert!(matches!(
        read_unredacted(redacted_event("m.room.encrypted", &ciphertext)).await,
        Ok(UnredactedEventView::Undecryptable)
    ));
}

#[tokio::test]
async fn unredacted_event_needs_the_server_to_advertise_msc2815() {
    let features = json!({"fi.mau.msc2815": false});
    let (server, client) = server_with_features("v1.19", features).await;
    let room_id = room_id!("!plain:example.org");
    server.sync_joined_room(&client, room_id).await;
    let core = core_for(&server, client).await;

    let params = UnredactedEventParams {
        room_id: room_id.to_owned(),
        event_id: event_id!("$gone").to_owned(),
    };
    let reason = refusal(core.run(params).await);

    assert!(matches!(reason, RpcCode::Unsupported), "{reason:?}");
}

struct OpenTimeline {
    _core: Arc<Core>,
    events: UnboundedReceiver<CoreEvent>,
    subscription: SubscriptionId,
    items: Vec<TimelineItemView>,
}

impl OpenTimeline {
    async fn open(core: Arc<Core>, events: UnboundedReceiver<CoreEvent>, room_id: &RoomId) -> Self {
        let SubscribeOk {
            subscription,
            items,
            ..
        } = core.run(live(room_id)).await.unwrap();
        Self {
            _core: core,
            events,
            subscription,
            items,
        }
    }

    async fn wait_until(&mut self, shown: impl Fn(&[TimelineItemView]) -> bool) {
        while !shown(&self.items) {
            let diffs = next_event(&mut self.events, |event| match event {
                CoreEvent::TimelineDiff {
                    subscription,
                    diffs,
                } if subscription == self.subscription => Some(diffs),
                _ => None,
            })
            .await;
            for diff in &diffs {
                apply_diff(&mut self.items, diff);
            }
        }
    }
}

fn reasons(items: &[TimelineItemView]) -> Vec<Option<&str>> {
    items
        .iter()
        .filter_map(|item| match &item.content {
            TimelineItemContentView::Redacted { reason, .. } => Some(reason.as_deref()),
            _ => None,
        })
        .collect()
}

fn redaction(id: &str, ts: u64, redacts: &str, reason: Option<&str>) -> Value {
    let mut redaction = json!({
        "type": "m.room.redaction", "sender": User::Alice.to_string(), "event_id": id,
        "origin_server_ts": ts, "redacts": redacts, "content": {"redacts": redacts},
    });
    if let Some(reason) = reason {
        redaction["content"]["reason"] = json!(reason);
    }
    redaction
}

async fn sync_timeline_event(
    server: &MatrixMockServer,
    client: &Client,
    room_id: &RoomId,
    event: Value,
) {
    let room = JoinedRoomBuilder::new(room_id).add_timeline_event(raw(&event));
    server.sync_room(client, room).await;
}

fn hey(sender: &impl ToString) -> Value {
    message(
        "$target",
        &sender.to_string(),
        1,
        json!({"msgtype": "m.text", "body": "hey"}),
    )
}

#[tokio::test]
async fn a_live_redaction_shows_its_reason_in_an_open_timeline() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!reason:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    sync_timeline_event(&server, &client, room_id, hey(&User::Alice)).await;
    let (core, events) = signed_in_core(&server, client.clone()).await;
    core.signed_in().unwrap().watch_redactions();
    let mut timeline = OpenTimeline::open(core, events, room_id).await;

    let spam = redaction("$redaction", 1_000_000, "$target", Some("spam"));
    sync_timeline_event(&server, &client, room_id, spam).await;

    timeline
        .wait_until(|items| reasons(items).first() == Some(&Some("spam")))
        .await;
}

#[tokio::test]
async fn redacting_a_redaction_takes_its_reason_off_an_open_timeline() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!scrub:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    sync_timeline_event(&server, &client, room_id, hey(&User::Alice)).await;
    let (core, events) = signed_in_core(&server, client.clone()).await;
    core.signed_in().unwrap().watch_redactions();
    let mut timeline = OpenTimeline::open(core, events, room_id).await;

    let rude = redaction("$redaction", 1_000_000, "$target", Some("rude"));
    let scrub = redaction("$scrub", 1_000_001, "$redaction", None);
    for (redaction, shown) in [(rude, Some("rude")), (scrub, None)] {
        sync_timeline_event(&server, &client, room_id, redaction).await;
        timeline
            .wait_until(|items| reasons(items).first() == Some(&shown))
            .await;
    }
}

#[tokio::test]
async fn a_stored_reason_whose_redaction_was_redacted_is_not_shown() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!stored:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    let core = core_for(&server, client.clone()).await;
    for event in [
        hey(&User::Alice),
        redaction("$redaction", 1_000_000, "$target", Some("rude")),
        redaction("$scrub", 1_000_001, "$redaction", None),
    ] {
        sync_timeline_event(&server, &client, room_id, event).await;
    }

    let SubscribeOk { items, .. } = core.run(live(room_id)).await.unwrap();

    assert_eq!(reasons(&items), [None]);
}

#[tokio::test]
async fn a_queued_reproxy_reaches_an_open_timeline_before_the_server_echoes_it() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!reproxy:example.org");
    server.mock_room_state_encryption().plain().mount().await;
    server.mock_room_send().error500().mount().await;
    let own = client.user_id().unwrap().to_owned();
    sync_timeline_event(&server, &client, room_id, hey(&own)).await;
    let (core, events) = signed_in_core(&server, client.clone()).await;
    let mut timeline = OpenTimeline::open(core, events, room_id).await;

    let edit = json!({
        "msgtype": "m.text",
        "body": "* hey",
        "m.new_content": {"msgtype": "m.text", "body": "hey"},
        "m.relates_to": {"rel_type": "m.replace", "event_id": "$target"},
        "com.beeper.per_message_profile": {"id": "kris", "displayname": "Kris"},
    });
    let room = client.get_room(room_id).unwrap();
    room.send_queue()
        .send_raw(raw(&edit), MessageLikeEventType::RoomMessage.to_string())
        .await
        .unwrap();

    let profile_name = |items: &[TimelineItemView]| {
        items
            .iter()
            .find(|item| item.event_id.as_deref() == Some(event_id!("$target")))
            .and_then(|item| item.per_message_profile.as_ref()?.display_name.clone())
    };
    timeline
        .wait_until(|items| profile_name(items).is_some())
        .await;
    assert_eq!(profile_name(&timeline.items).as_deref(), Some("Kris"));
}

#[tokio::test]
async fn a_remote_profile_the_homeserver_rejects_is_not_found() {
    let (server, client) = server_and_client().await;
    get_match(&server, r"^/_matrix/client/v3/profile/")
        .refuse(400, "M_BAD_JSON")
        .await;
    let core = core_for(&server, client).await;

    let user_id = owned_user_id!("@remote:other.example");
    let reason = refusal(
        core.run(account::UserProfileParams {
            user_id,
            max_age_ms: None,
            urgent: false,
        })
        .await,
    );

    assert!(matches!(reason, RpcCode::NotFound), "{reason:?}");
}

async fn resolve_lobby(server: &MatrixMockServer, servers: &[String]) {
    get_match(server, "^/_matrix/client/v3/directory/room/")
        .json(json!({"room_id": "!target:creator.example", "servers": servers}))
        .await;
}

async fn accept_target(server: &MatrixMockServer, verb: &str) {
    post_match(server, format!("^/_matrix/client/v3/{verb}/(!|%21)target"))
        .once()
        .json(json!({"room_id": "!target:creator.example"}))
        .await;
}

async fn joined_via(server: &MatrixMockServer) -> Vec<String> {
    let requests = requests(server).await;
    requests
        .iter()
        .find(|request| request.url.path().contains("/join/"))
        .unwrap()
        .url
        .query_pairs()
        .filter(|(key, _)| key == "via")
        .map(|(_, value)| value.into_owned())
        .collect()
}

#[tokio::test]
async fn writing_a_profile_field_looks_the_own_profile_up_again() {
    let (server, client) = server_and_client().await;
    let user_id = client.user_id().unwrap().to_owned();
    get_match(&server, r"^/_matrix/client/v3/profile/")
        .times(2)
        .json(json!({"displayname": "Me"}))
        .await;
    put_match(&server, "/profile/").json(json!({})).await;
    let core = core_for(&server, client).await;
    let own_profile = || account::UserProfileParams {
        user_id: user_id.clone(),
        max_age_ms: None,
        urgent: false,
    };

    core.run(own_profile()).await.unwrap();
    core.run(own_profile()).await.unwrap();
    core.run(account::SetProfileFieldParams {
        field: "displayname".to_owned(),
        value: Some(json!("New")),
    })
    .await
    .unwrap();
    core.run(own_profile()).await.unwrap();
}

#[tokio::test]
async fn join_by_alias_routes_through_the_resolved_servers_and_the_caller_via() {
    let (server, client) = server_and_client().await;
    resolve_lobby(&server, &["resolved.example".to_owned()]).await;
    accept_target(&server, "join").await;
    let session = session_for(&server, client).await;

    let room_id = session
        .join_room("#lobby:alias.example", &["child.example".to_owned()])
        .await
        .unwrap();

    assert_eq!(room_id, "!target:creator.example");
    assert_eq!(
        joined_via(&server).await,
        [
            "child.example",
            "alias.example",
            "creator.example",
            "resolved.example"
        ]
    );
}

#[tokio::test]
async fn joining_a_room_we_are_banned_from_says_so_with_the_reason() {
    let (server, client) = server_and_client().await;
    let room_id = room_id!("!banned:example.org");
    let moderator = user_id!("@mod:example.org");
    let ban = EventFactory::new()
        .room(room_id)
        .sender(moderator)
        .member(moderator)
        .banned(client.user_id().unwrap())
        .reason("  spam  ");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_left_room(LeftRoomBuilder::new(room_id).add_timeline_event(ban));
        })
        .await;
    post_match(&server, "^/_matrix/client/v3/join/")
        .refuse(403, "M_FORBIDDEN")
        .await;
    let session = session_for(&server, client).await;

    let reason = refusal(session.join_room(room_id.as_str(), &[]).await);

    assert!(
        matches!(&reason, RpcCode::Banned { reason: Some(reason) } if reason == "spam"),
        "{reason:?}"
    );
}

#[tokio::test]
async fn join_by_alias_caps_the_servers_of_a_big_room() {
    let (server, client) = server_and_client().await;
    let resolved: Vec<_> = (0..500).map(|i| format!("s{i}.example")).collect();
    resolve_lobby(&server, &resolved).await;
    accept_target(&server, "join").await;
    let session = session_for(&server, client).await;

    session
        .join_room("#lobby:alias.example", &[])
        .await
        .unwrap();

    let via = joined_via(&server).await;
    assert_eq!(via.len(), 10);
    assert_eq!(via[..3], ["alias.example", "creator.example", "s0.example"]);
}

#[tokio::test]
async fn accepting_an_invite_joins_through_the_inviter_server() {
    let (server, client) = server_and_client().await;
    let invite = stripped_state_event!({
        "type": "m.room.member", "sender": "@friend:inviter.example",
        "state_key": client.user_id().unwrap(), "content": { "membership": "invite" }
    });
    let target = room_id!("!target:creator.example");
    server
        .mock_sync()
        .ok_and_run(&client, |builder| {
            builder.add_invited_room(InvitedRoomBuilder::new(target).add_state_event(invite));
        })
        .await;
    accept_target(&server, "join").await;
    let session = session_for(&server, client).await;

    session.join_room(target.as_str(), &[]).await.unwrap();

    assert_eq!(
        joined_via(&server).await,
        ["inviter.example", "creator.example"]
    );
}

#[tokio::test]
async fn knock_by_alias_targets_the_resolved_room_id() {
    let (server, client) = server_and_client().await;
    resolve_lobby(&server, &[]).await;
    accept_target(&server, "knock").await;
    let session = session_for(&server, client).await;

    let room_id = session
        .knock_room("#lobby:alias.example", &[], None)
        .await
        .unwrap();

    assert_eq!(room_id, "!target:creator.example");
}

#[tokio::test]
async fn dehydrated_device_reports_the_server_and_the_preference() {
    let (server, client) = server_and_client().await;
    let core = core_for(&server, client).await;
    let preference = format!(r"/account_data/{}$", regex_lite::escape(PREFERENCE_EVENT));
    let status = async || core.run(DehydratedDeviceParams {}).await.unwrap();

    let device = server
        .mock_get_dehydrated_device()
        .error_unrecognized()
        .mount_as_scoped()
        .await;
    assert_eq!(status().await, DehydratedDeviceView::Unsupported);
    drop(device);

    let unset = Mock::given(method("GET"))
        .and(path_regex(&preference))
        .respond_with(refused(404, "M_NOT_FOUND"))
        .mount_as_scoped(server.server())
        .await;
    let device = server
        .mock_get_dehydrated_device()
        .not_found()
        .mount_as_scoped()
        .await;
    assert_eq!(status().await, DehydratedDeviceView::NeedsRecoveryKey);
    drop(device);
    let device = server
        .mock_get_dehydrated_device()
        .ok(&owned_device_id!("DEHYDRATED"), json!({}))
        .mount_as_scoped()
        .await;
    assert_eq!(status().await, DehydratedDeviceView::Active);
    drop((device, unset));

    put_match(&server, &preference).once().json(json!({})).await;
    get_match(&server, preference)
        .json(json!({"enabled": false}))
        .await;
    server
        .mock_delete_dehydrated_device()
        .ok(&owned_device_id!("DEHYDRATED"))
        .mock_once()
        .mount()
        .await;
    server
        .mock_get_dehydrated_device()
        .not_found()
        .mount()
        .await;

    let disabled = core.run(SetDehydratedDeviceParams { enabled: false }).await;
    assert_eq!(disabled.unwrap(), DehydratedDeviceView::Disabled);
    assert_eq!(
        last_body(&server, "PUT", PREFERENCE_EVENT).await,
        json!({"enabled": false})
    );
}

#[tokio::test]
async fn a_revoked_token_reads_as_logged_out() {
    let (server, client) = server_and_client().await;
    let revoked =
        json!({"errcode": "M_UNKNOWN_TOKEN", "error": "Token not active", "soft_logout": false});
    get_match(&server, "/profile/")
        .with(ResponseTemplate::new(401).set_body_json(revoked))
        .await;
    let (core, _events) = Core::new("test", Box::new(MemorySessionStore::default()));

    let profile = client.account().fetch_user_profile().await;
    let reason = refusal(profile.or_failed(&core, "webpusher_support"));

    assert!(matches!(reason, RpcCode::NotLoggedIn), "{reason:?}");
}

#[tokio::test]
async fn missing_media_is_reported_apart_from_a_failing_server() {
    let (server, client) = media_server().await;
    for (name, status) in [("gone", 404), ("flaky", 502)] {
        get(&server, format!("{DOWNLOAD}/example.org/{name}"))
            .with(ResponseTemplate::new(status))
            .await;
    }
    let session = session_for(&server, client).await;
    let download = async |uri: &str| {
        let fetched = session.fetch_media(uri.to_owned(), 0, 0, true).await;
        refusal(fetched)
    };

    let gone = download("mxc://example.org/gone").await;
    assert!(matches!(gone, RpcCode::MediaNotFound), "{gone:?}");
    let flaky = download("mxc://example.org/flaky").await;
    assert!(matches!(flaky, RpcCode::Unavailable), "{flaky:?}");
}

#[tokio::test]
async fn a_private_space_link_is_never_written_to_the_space() {
    async fn refuses<C: Handler>(core: &Arc<Core>, command: &Value) {
        let command: C = serde_json::from_value(command.clone()).unwrap();
        refusal(core.run(command).await);
    }
    let (server, client) = server_and_client().await;
    let space = room_id!("!space:example.org");
    let chat = room_id!("!chat:example.org");
    server.sync_joined_room(&client, space).await;
    server.sync_joined_room(&client, chat).await;
    let private = json!({"rooms": {chat.as_str(): [space]}});
    sync_account_data(&server, &client, "moe.sable.dm_spaces", private).await;
    get_match(&server, "/members")
        .json(json!({"chunk": []}))
        .await;
    put_match(&server, "/state/m.space.child/")
        .times(0)
        .json(json!({"event_id": "$child"}))
        .await;
    let core = core_for(&server, client).await;

    let mut link = json!({"space_id": space, "room_id": chat});
    refuses::<AddParams>(&core, &link).await;
    refuses::<spaces::RemoveParams>(&core, &link).await;
    link["via"] = json!(["example.org"]);
    link["order"] = json!("a");
    refuses::<SetChildOrderParams>(&core, &link).await;
    link["suggested"] = json!(true);
    refuses::<SetChildSuggestedParams>(&core, &link).await;
}

#[tokio::test]
async fn another_rooms_tombstone_does_not_choose_who_we_join_through() {
    let (server, client) = server_and_client().await;
    let moved = json!({"body": "moved", "replacement_room": "!target"});
    let claim = state("@mallory:evil.example", "m.room.tombstone", "", moved);
    let spam = JoinedRoomBuilder::new(room_id!("!spam")).add_state_event(claim);
    server.sync_room(&client, spam).await;
    let session = session_for(&server, client).await;

    let _ = session
        .join_room("!target", &["good.example".to_owned()])
        .await;

    let requests = requests(&server).await;
    let join = requests
        .iter()
        .find(|request| request.url.path().contains("/join/"))
        .unwrap();
    let query = join.url.query().unwrap();
    assert!(query.contains("good.example"), "{query}");
    assert!(!query.contains("evil.example"), "{query}");
}

#[rstest]
#[case::managed(50, true)]
#[case::not_managed(0, false)]
#[tokio::test]
async fn only_a_space_we_manage_routes_a_child_we_are_not_in(
    #[case] power: i64,
    #[case] routed: bool,
) {
    let (server, client) = server_and_client().await;
    let alice = "@alice:other.org";
    let create = json!({"type": "m.space", "room_version": "11"});
    let levels = json!({"state_default": 50, "users": {"@example:localhost": power}});
    let child = json!({"via": ["other.org"]});
    let from = JoinedRoomBuilder::new(room_id!("!from")).add_state_bulk([
        state(alice, "m.room.create", "", create),
        state(alice, "m.room.power_levels", "", levels),
        state(alice, "m.space.child", "!elsewhere", child.clone()),
    ]);
    server.sync_room(&client, from).await;
    server.sync_joined_room(&client, room_id!("!to")).await;
    put_match(&server, "/state/m.space.child/")
        .and(body_json(&child))
        .times(u64::from(routed))
        .json(json!({"event_id": "$moved"}))
        .await;
    let core = core_for(&server, client).await;

    let added = AddParams {
        space_id: room_id!("!to").to_owned(),
        room_id: room_id!("!elsewhere").to_owned(),
        suggested: None,
    };

    assert_eq!(core.run(added).await.is_ok(), routed);
}

fn new_room() -> CreateParams {
    CreateParams {
        name: Some("General".to_owned()),
        topic: None,
        kind: RoomKind::Text,
        public: false,
        encrypted: false,
        invite: Vec::new(),
        additional_creators: Vec::new(),
        parent_space: None,
        alias: None,
        room_version: None,
        join_rule: None,
        federate: true,
        is_direct: false,
        predecessor: None,
    }
}

#[tokio::test]
async fn room_creation_declares_and_invites_additional_creators() {
    let (server, client) = server_and_client().await;
    post(&server, "/_matrix/client/v3/createRoom")
        .and(body_partial_json(json!({
            "room_version": "12",
            "creation_content": {
                "additional_creators": ["@bob:example.org", "@carol:example.org"],
            },
        })))
        .once()
        .json(json!({"room_id": "!new:example.org"}))
        .await;
    let core = core_for(&server, client).await;
    let bob = owned_user_id!("@bob:example.org");

    core.run(CreateParams {
        invite: vec![bob.clone(), owned_user_id!("@dana:example.org")],
        additional_creators: vec![bob, owned_user_id!("@carol:example.org")],
        room_version: Some("12".to_owned()),
        ..new_room()
    })
    .await
    .unwrap();

    let body = sent(&server, "/createRoom").await;
    assert_eq!(
        body["invite"],
        json!([
            "@bob:example.org",
            "@dana:example.org",
            "@carol:example.org"
        ])
    );
}

#[tokio::test]
async fn inviting_as_direct_marks_the_create_request_and_the_room_as_a_dm() {
    let (server, client) = server_and_client().await;
    post(&server, "/_matrix/client/v3/createRoom")
        .and(body_partial_json(
            json!({"is_direct": true, "invite": ["@bob:example.org"]}),
        ))
        .once()
        .json(json!({"room_id": "!new:example.org"}))
        .await;
    get_match(&server, r"/_matrix/client/v3/user/.*/account_data/m.direct")
        .json(json!({}))
        .await;
    put_match(&server, r"/_matrix/client/v3/user/.*/account_data/m.direct")
        .and(body_partial_json(
            json!({"@bob:example.org": ["!new:example.org"]}),
        ))
        .once()
        .json(json!({}))
        .await;
    let core = core_for(&server, client).await;

    core.run(CreateParams {
        invite: vec![owned_user_id!("@bob:example.org")],
        is_direct: true,
        ..new_room()
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn a_new_room_opens_the_call_slots_of_both_client_generations() {
    let (server, client) = server_and_client().await;
    post(&server, "/_matrix/client/v3/createRoom")
        .json(json!({"room_id": "!new:example.org"}))
        .await;
    let core = core_for(&server, client).await;

    core.run(CreateParams {
        encrypted: true,
        ..new_room()
    })
    .await
    .unwrap();

    let body = sent(&server, "/createRoom").await;
    let slots: Vec<_> = body["initial_state"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["type"].as_str().unwrap().ends_with("rtc.slot"))
        .map(|event| {
            let status = &event["content"]["status"];
            json!([event["type"], event["state_key"], status])
        })
        .collect();
    assert_eq!(
        slots,
        [
            json!(["m.rtc.slot", "m.call#room", "open"]),
            json!(["org.matrix.msc4143.rtc.slot", "m.call#ROOM", "open"]),
        ]
    );
}

#[tokio::test]
async fn a_room_created_in_a_space_names_it_as_its_canonical_parent() {
    let (server, client) = server_and_client().await;
    let space_id = room_id!("!space:example.org");
    server.sync_joined_room(&client, space_id).await;
    post(&server, "/_matrix/client/v3/createRoom")
        .once()
        .json(json!({"room_id": "!new:example.org"}))
        .await;
    put_match(&server, "/state/m.space.child/")
        .once()
        .json(json!({"event_id": "$child"}))
        .await;
    let core = core_for(&server, client).await;

    core.run(CreateParams {
        parent_space: Some(space_id.to_owned()),
        ..new_room()
    })
    .await
    .unwrap();

    let body = sent(&server, "/createRoom").await;
    let parent = body["initial_state"]
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["type"] == "m.space.parent")
        .unwrap();
    assert_eq!(
        parent,
        &json!({
            "type": "m.space.parent",
            "state_key": "!space:example.org",
            "content": {"via": ["localhost"], "canonical": true}
        })
    );
}

/// Adds `!chat` to `!space`, or removes it, and returns the body of the `m.space.parent` write to
/// the chat, if any. The space's only member is on `space.org`, so its route differs from ours.
async fn space_edit_writing_parent(
    remove: bool,
    power: i64,
    join_rule: Option<&str>,
    parents: &[(&str, Value)],
    parent_sends: u64,
) -> Option<Value> {
    let (server, client) = server_and_client().await;
    let space_id = room_id!("!space:space.org").to_owned();
    let room_id = room_id!("!chat:space.org").to_owned();
    let mod_state = |kind, key, content| state("@mod:space.org", kind, key, content);

    let create = json!({"type": "m.space", "room_version": "11"});
    let levels = json!({"users": {"@mod:space.org": 100}});
    let mut space = JoinedRoomBuilder::new(&space_id).add_state_bulk([
        mod_state("m.room.create", "", create),
        mod_state("m.room.power_levels", "", levels),
        mod_state(
            "m.room.member",
            "@mod:space.org",
            json!({"membership": "join"}),
        ),
    ]);
    if let Some(join_rule) = join_rule {
        let rule = json!({"join_rule": join_rule});
        space = space.add_state_event(mod_state("m.room.join_rules", "", rule));
    }
    server.sync_room(&client, space).await;

    let levels = json!({"state_default": 50, "users": {"@example:localhost": power}});
    let claims = parents
        .iter()
        .map(|(key, content)| mod_state("m.space.parent", key, content.clone()));
    let chat = JoinedRoomBuilder::new(&room_id)
        .add_state_event(mod_state(
            "m.room.create",
            "",
            json!({"room_version": "11"}),
        ))
        .add_state_event(mod_state("m.room.power_levels", "", levels))
        .add_state_bulk(claims);
    server.sync_room(&client, chat).await;

    get_match(&server, "/members")
        .json(json!({"chunk": []}))
        .await;
    put(
        &server,
        format!("/_matrix/client/v3/rooms/{space_id}/state/m.space.child/{room_id}"),
    )
    .once()
    .json(json!({"event_id": "$child"}))
    .await;
    let parent_path = format!("/_matrix/client/v3/rooms/{room_id}/state/m.space.parent/{space_id}");
    put(&server, parent_path.clone())
        .times(parent_sends)
        .json(json!({"event_id": "$parent"}))
        .await;
    let core = core_for(&server, client).await;

    if remove {
        core.run(spaces::RemoveParams { space_id, room_id })
            .await
            .unwrap();
    } else {
        core.run(AddParams {
            space_id,
            room_id,
            suggested: None,
        })
        .await
        .unwrap();
    }

    let requests = requests(&server).await;
    requests
        .iter()
        .find(|request| request.method.as_str() == "PUT" && request.url.path() == parent_path)
        .map(|request| request.body_json().unwrap())
}

async fn add_to_space_declaring_parent(
    power: i64,
    parents: &[(&str, Value)],
    parent_sends: u64,
) -> Option<Value> {
    space_edit_writing_parent(false, power, Some("restricted"), parents, parent_sends).await
}

#[tokio::test]
async fn adding_a_room_to_a_space_names_the_space_as_its_canonical_parent() {
    let parent = add_to_space_declaring_parent(100, &[], 1).await.unwrap();

    assert_eq!(parent, json!({ "via": ["space.org"], "canonical": true }));
}

#[tokio::test]
async fn a_room_with_a_canonical_parent_names_another_space_as_non_canonical() {
    let other = json!({ "via": ["example.org"], "canonical": true });
    let parent = add_to_space_declaring_parent(100, &[("!other:example.org", other)], 1)
        .await
        .unwrap();

    assert_eq!(parent["via"], json!(["space.org"]));
    assert_ne!(parent["canonical"], json!(true));
}

#[tokio::test]
async fn a_room_we_cannot_edit_is_added_without_naming_its_space() {
    assert_eq!(add_to_space_declaring_parent(0, &[], 0).await, None);
}

#[tokio::test]
async fn an_invalid_claim_on_the_space_is_repaired() {
    let broken = json!({ "via": [], "canonical": true });
    let parent = add_to_space_declaring_parent(100, &[("!space:space.org", broken)], 1)
        .await
        .unwrap();

    assert_eq!(parent, json!({ "via": ["space.org"], "canonical": true }));
}

#[rstest]
#[case::invite_only(Some("invite"))]
#[case::private(Some("private"))]
#[case::unknown(None)]
#[tokio::test]
async fn an_invite_only_or_unknown_space_is_not_named_by_the_room(#[case] join_rule: Option<&str>) {
    assert_eq!(
        space_edit_writing_parent(false, 100, join_rule, &[], 0).await,
        None
    );
}

#[tokio::test]
async fn removing_a_room_from_a_space_unnames_the_space() {
    let named = json!({ "via": ["space.org"], "canonical": true });
    let parent = space_edit_writing_parent(true, 100, None, &[("!space:space.org", named)], 1)
        .await
        .unwrap();

    assert_eq!(parent, json!({}));
}

#[tokio::test]
async fn a_room_we_cannot_edit_keeps_naming_a_space_it_left() {
    let named = json!({ "via": ["space.org"] });
    assert_eq!(
        space_edit_writing_parent(true, 0, None, &[("!space:space.org", named)], 0).await,
        None
    );
}

#[tokio::test]
async fn an_upgraded_room_keeps_its_place_in_the_spaces_it_was_in() {
    let (server, client) = server_and_client().await;
    let me = "@example:localhost";
    let create = json!({"type": "m.space", "room_version": "11"});
    let levels = json!({"state_default": 50, "users": {me: 100}});
    let listed = json!({"via": ["localhost"], "order": "a", "suggested": true});
    let space = JoinedRoomBuilder::new(room_id!("!space:localhost")).add_state_bulk([
        state(me, "m.room.create", "", create),
        state(me, "m.room.power_levels", "", levels),
        state(me, "m.space.child", "!old:localhost", listed.clone()),
    ]);
    server.sync_room(&client, space).await;
    let parent = json!({"via": ["localhost"], "canonical": true});
    let claim = state(me, "m.space.parent", "!space:localhost", parent.clone());
    let old = JoinedRoomBuilder::new(room_id!("!old:localhost")).add_state_event(claim);
    server.sync_room(&client, old).await;
    post(&server, "/_matrix/client/v3/rooms/!old:localhost/upgrade")
        .json(json!({"replacement_room": "!new:localhost"}))
        .await;
    for (at, body) in [
        (
            "!new:localhost/state/m.space.parent/!space:localhost",
            parent,
        ),
        (
            "!space:localhost/state/m.space.child/!new:localhost",
            listed,
        ),
        (
            "!space:localhost/state/m.space.child/!old:localhost",
            json!({}),
        ),
    ] {
        put(&server, format!("/_matrix/client/v3/rooms/{at}"))
            .and(body_json(body))
            .once()
            .json(json!({"event_id": "$sent"}))
            .await;
    }
    let core = core_for(&server, client).await;

    let replacement = core
        .run(rooms::UpgradeParams {
            room_id: room_id!("!old:localhost").to_owned(),
            new_version: "11".to_owned(),
            additional_creators: Vec::new(),
        })
        .await
        .unwrap();

    assert_eq!(replacement, "!new:localhost");
}
