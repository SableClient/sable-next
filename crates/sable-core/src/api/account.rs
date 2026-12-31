use std::sync::Arc;
use std::sync::atomic::Ordering;

use matrix_sdk::ruma::api::client::profile::{PropagateTo, set_profile_field};
use matrix_sdk::ruma::profile::{ProfileFieldName, ProfileFieldValue};
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId, OwnedUserId, UserId};
use sable_macros::rpc;
use serde::{Deserialize, Serialize};

use super::Json;
use crate::media::mxc_uri;
use crate::profiles::profile_view;
use crate::protocol::{
    InviteTriageView, MediaPreviewConfigView, MediaPreviewsView, MutualRoomView,
    NotificationModeView, PresenceOverrideView, PresenceSharingEdit, PresenceSharingView,
    PresenceView, ProfileOverridesView, ProfileView, RpcCode, RpcError, SealedAccountDataView,
    ThreadSidebarView, UserDirectoryEntryView,
};
use crate::{Core, ResultExt, SignedIn};

pub use crate::account_documents::SetMediaPreviewConfigParams;
pub use crate::bookmarks_view::SubscribeBookmarksOk;
pub use crate::messages::ReportUserParams;
pub use crate::password_reset::ChangePasswordParams;
pub use crate::profile_overrides::{AvatarEditView, SetProfileOverrideParams};
pub use crate::space_notifications_view::SubscribeSpaceNotificationsOk;

domain! {
    set_read_receipts,
    user_profile,
    user_profile_source,
    user_relations,
    well_known,
    data_types,
    data,
    set_data,
    sealed_data,
    set_sealed_data,
    set_display_name,
    set_avatar_url,
    set_profile_field,
    contacts,
    ignored_users,
    invite_triage,
    set_direct,
    ignore_user,
    unignore_user,
    report_user,
    deactivate_account,
    change_password,
    password_change_enabled,
    set_presence,
    set_device_activity,
    fetch_presence,
    presence_sharing,
    edit_presence_sharing,
    presence_override,
    set_presence_override,
    search_user_directory,
    dismissed_invites,
    set_invite_dismissed,
    set_thread_pin,
    set_thread_dismissed,
    subscribe_bookmarks,
    set_bookmark,
    media_preview_config,
    set_media_preview_config,
    set_room_media_previews,
    dm_spaces,
    set_dm_spaces,
    subscribe_space_notifications,
    set_space_notification,
    set_space_notification_exempt,
    profile_overrides,
    set_profile_override,
}

#[rpc]
async fn deactivate_account(
    session: &SignedIn,
    #[serde(default)] password: Option<String>,
) -> Result<Option<String>, RpcError> {
    session.deactivate_account(password).await
}

#[rpc]
async fn change_password(session: &SignedIn, params: ChangePasswordParams) -> Result<(), RpcError> {
    session.change_password(params).await
}

#[rpc]
async fn password_change_enabled(session: &SignedIn) -> Result<bool, RpcError> {
    session.password_change_enabled().await
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum ProfilePropagationView {
    All,
    Unchanged,
    None,
}

#[rpc]
async fn user_profile(
    session: &SignedIn,
    user_id: OwnedUserId,
    #[serde(default)] max_age_ms: Option<u64>,
    #[serde(default)] urgent: bool,
) -> Result<ProfileView, RpcError> {
    let max_age = max_age_ms.map(std::time::Duration::from_millis);
    let fetch = || async {
        let response = session
            .client()
            .account()
            .fetch_user_profile_of(&user_id)
            .await
            .map_err(|error| session.core().profile_error(&error))?;
        Ok(profile_view(user_id.clone(), &response))
    };
    let mut profile = session
        .state()
        .profiles
        .get(&user_id, max_age, urgent, fetch)
        .await?;
    session.core().nicknames().apply_profile(&mut profile);
    Ok(profile)
}

#[rpc]
async fn user_profile_source(session: &SignedIn, user_id: OwnedUserId) -> Result<String, RpcError> {
    let response = session
        .client()
        .account()
        .fetch_user_profile_of(&user_id)
        .await
        .map_err(|error| session.core().profile_error(&error))?;
    let fields = response
        .iter()
        .map(|(field, value)| (field.as_str().to_owned(), value.clone()))
        .collect::<serde_json::Map<_, _>>();
    serde_json::to_string_pretty(&fields).or_failed(session.core(), "user_profile_source")
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct UserRelationsOk {
    pub mutual_rooms: Vec<MutualRoomView>,
    pub ignored: bool,
}

#[rpc]
async fn user_relations(
    session: &SignedIn,
    user_id: OwnedUserId,
) -> Result<UserRelationsOk, RpcError> {
    let client = session.client();
    let ignored = ignored_users(session)
        .await?
        .iter()
        .any(|ignored| ignored == user_id.as_str());
    let mutual_rooms = fetch_mutual_rooms(client, &user_id)
        .await
        .or_failed(session.core(), "user_relations")?;

    Ok(UserRelationsOk {
        mutual_rooms,
        ignored,
    })
}

async fn fetch_mutual_rooms(
    client: &matrix_sdk::Client,
    user_id: &UserId,
) -> matrix_sdk::Result<Vec<MutualRoomView>> {
    let mut rooms = Vec::new();
    let mut from: Option<String> = None;
    loop {
        let response = match client.get_mutual_rooms(user_id, from.as_deref()).await {
            Ok(response) => response,
            Err(matrix_sdk::Error::Http(error))
                if matches!(
                    *error,
                    matrix_sdk::HttpError::IntoHttp(
                        ruma::api::error::IntoHttpError::NoUnstablePath
                    )
                ) =>
            {
                return Ok(Vec::new());
            }
            Err(error) => return Err(error),
        };
        rooms.extend(response.joined.into_iter().map(|room_id| {
            let room = client.get_room(&room_id);
            MutualRoomView {
                name: room.as_ref().and_then(|room| {
                    room.cached_display_name()
                        .map(|name| name.to_string())
                        .or_else(|| room.name())
                }),
                is_space: room.as_ref().is_some_and(|room| room.is_space()),
                room_id,
            }
        }));
        from = response.next_batch;
        if from.is_none() {
            return Ok(rooms);
        }
    }
}

#[rpc]
async fn well_known(session: &SignedIn) -> Result<Option<Json>, RpcError> {
    Ok(session.well_known().await?.map(Json))
}

#[rpc]
async fn data_types(session: &SignedIn) -> Result<Vec<String>, RpcError> {
    session.account_data_types().await
}

#[rpc(ends_with_session)]
async fn data(session: &SignedIn, event_type: String) -> Result<Option<Json>, RpcError> {
    session
        .remember_account_data_type(event_type.as_str())
        .await;
    let content = session
        .global_account_data(event_type.into(), "account_data")
        .await?
        .and_then(|raw| raw.deserialize_as::<serde_json::Value>().ok());
    Ok(content.map(Json))
}

#[rpc]
async fn set_data(
    session: &SignedIn,
    event_type: String,
    content: serde_json::Value,
) -> Result<(), RpcError> {
    // Server-managed since MSC4010.
    if matches!(event_type.as_str(), "m.push_rules" | "m.fully_read") {
        return Err(RpcCode::Unsupported.into());
    }
    let _guard = session.state().account_data_writes.lock().await;
    session.set_account_data(&event_type, &content).await
}

#[rpc]
async fn sealed_data(
    session: &SignedIn,
    event_type: String,
) -> Result<SealedAccountDataView, RpcError> {
    session
        .remember_account_data_type(event_type.as_str())
        .await;
    session.sealed_account_data(&event_type).await
}

#[rpc]
async fn set_sealed_data(
    session: &SignedIn,
    event_type: String,
    content: serde_json::Value,
) -> Result<(), RpcError> {
    session
        .remember_account_data_type(event_type.as_str())
        .await;
    session.set_sealed_account_data(&event_type, &content).await
}

/// `null` clears it.
#[rpc]
async fn set_display_name(
    session: &SignedIn,
    #[serde(default)] name: Option<String>,
    propagate_to: ProfilePropagationView,
) -> Result<(), RpcError> {
    const LABEL: &str = "set_display_name";
    let name = name.as_deref();
    if !propagate_profile_field(session, "displayname", name, propagate_to, LABEL).await? {
        session
            .client()
            .account()
            .set_display_name(name)
            .await
            .or_failed(session.core(), LABEL)?;
    }

    session.forget_own_profile();

    Ok(())
}

/// An `mxc:` URI from the carrier's `uploadMedia`. `null` clears it.
#[rpc]
async fn set_avatar_url(
    session: &SignedIn,
    #[serde(default)] url: Option<String>,
    propagate_to: ProfilePropagationView,
) -> Result<(), RpcError> {
    const LABEL: &str = "set_avatar_url";
    let url = match url {
        Some(url) => Some(mxc_uri(&url)?),
        None => None,
    };

    let value = url.as_ref().map(|url| url.as_str());
    if !propagate_profile_field(session, "avatar_url", value, propagate_to, LABEL).await? {
        session
            .client()
            .account()
            .set_avatar_url(url.as_deref())
            .await
            .or_failed(session.core(), LABEL)?;
    }

    session.forget_own_profile();

    Ok(())
}

async fn propagate_profile_field(
    session: &SignedIn,
    field: &str,
    value: Option<&str>,
    propagate_to: ProfilePropagationView,
    label: &str,
) -> Result<bool, RpcError> {
    let client = session.client();
    let features = client
        .unstable_features()
        .await
        .or_failed(session.core(), label)?;
    if !crate::sync_support::profile_propagation_supported(&features) {
        return Ok(false);
    }
    let value = ProfileFieldValue::new(field, value.unwrap_or_default().into())
        .or_failed(session.core(), label)?;
    let mut request = set_profile_field::v3::Request::new(
        client.user_id().ok_or(RpcCode::NotLoggedIn)?.to_owned(),
        value,
    );
    request.propagate_to = profile_propagation(propagate_to);
    client
        .send(request)
        .await
        .or_failed(session.core(), label)?;
    Ok(true)
}

const fn profile_propagation(view: ProfilePropagationView) -> PropagateTo {
    match view {
        ProfilePropagationView::All => PropagateTo::All,
        ProfilePropagationView::Unchanged => PropagateTo::Unchanged,
        ProfilePropagationView::None => PropagateTo::None,
    }
}

#[rpc]
async fn set_profile_field(
    session: &SignedIn,
    field: String,
    #[serde(default)] value: Option<serde_json::Value>,
) -> Result<(), RpcError> {
    let account = session.client().account();
    match value {
        Some(value) => {
            let value = ProfileFieldValue::new(&field, value).map_err(|error| {
                session
                    .core()
                    .failed_with("set_profile_field_invalid_value", &error)
            })?;
            account
                .set_profile_field(value)
                .await
                .or_failed(session.core(), "set_profile_field")?;
        }
        None => {
            account
                .delete_profile_field(ProfileFieldName::from(field.as_str()))
                .await
                .or_failed(session.core(), "delete_profile_field")?;
        }
    }

    session.forget_own_profile();

    Ok(())
}

#[rpc]
async fn contacts(session: &SignedIn) -> Result<Vec<String>, RpcError> {
    Ok(session
        .client()
        .account()
        .get_3pids()
        .await
        .or_failed(session.core(), "account_contacts")?
        .threepids
        .into_iter()
        .filter(|identifier| identifier.medium.as_str() == "email")
        .map(|identifier| identifier.address)
        .collect())
}

#[rpc]
async fn ignored_users(session: &SignedIn) -> Result<Vec<String>, RpcError> {
    ignored_users(session).await
}

#[rpc]
async fn invite_triage(session: &SignedIn) -> Result<Vec<InviteTriageView>, RpcError> {
    Ok(crate::invites::triage(session.core(), session.client()).await)
}

/// `m.direct` is client-owned account data. Nothing else will correct it.
#[rpc]
async fn set_direct(
    session: &SignedIn,
    room_id: OwnedRoomId,
    direct: bool,
    #[serde(default)] user_id: Option<OwnedUserId>,
) -> Result<(), RpcError> {
    session.set_direct(&room_id, direct, user_id).await
}

/// Server-side, so it survives a reinstall.
#[rpc]
async fn ignore_user(session: &SignedIn, user_id: OwnedUserId) -> Result<(), RpcError> {
    edit_ignored_users(session, &user_id, true, "ignore_user").await
}

/// The SDK's `ignore_user` round-trips the list through a sorted map, which
/// rewrites the account data in key order. Editing the raw content keeps the
/// order the list was written in.
async fn edit_ignored_users(
    core: &SignedIn,
    user_id: &UserId,
    ignore: bool,
    label: &str,
) -> Result<(), RpcError> {
    if ignore && core.client().user_id() == Some(user_id) {
        return Err(core.core().failed(label, "a user cannot ignore themselves"));
    }
    core.update_account_data(&[IGNORED_USER_LIST], label, async |current| {
        Ok(with_ignored_user(current, user_id.as_str(), ignore))
    })
    .await?;
    Ok(())
}

/// Read from the account data, since the SDK's observable only fills once a sync changes the list.
async fn ignored_users(core: &SignedIn) -> Result<Vec<String>, RpcError> {
    let content = core
        .global_account_data(IGNORED_USER_LIST.into(), "ignored_users")
        .await?
        .and_then(|raw| raw.deserialize_as::<serde_json::Value>().ok());
    Ok(content
        .as_ref()
        .and_then(|content| content.get("ignored_users")?.as_object())
        .map(|users| users.keys().cloned().collect())
        .unwrap_or_default())
}

const IGNORED_USER_LIST: &str = "m.ignored_user_list";

fn with_ignored_user(
    current: Option<serde_json::Value>,
    user_id: &str,
    ignore: bool,
) -> Option<serde_json::Value> {
    let mut content = crate::lenient::object(current);
    let users = content
        .entry("ignored_users")
        .or_insert_with(|| serde_json::json!({}));
    if !users.is_object() {
        *users = serde_json::json!({});
    }
    let users = users.as_object_mut()?;
    let changed = if ignore {
        users
            .insert(user_id.to_owned(), serde_json::json!({}))
            .is_none()
    } else {
        users.shift_remove(user_id).is_some()
    };
    changed.then_some(serde_json::Value::Object(content))
}

#[rpc]
async fn unignore_user(session: &SignedIn, user_id: OwnedUserId) -> Result<(), RpcError> {
    edit_ignored_users(session, &user_id, false, "unignore_user").await
}

#[rpc]
async fn report_user(session: &SignedIn, params: ReportUserParams) -> Result<(), RpcError> {
    session.report_user(params).await
}

#[rpc]
async fn set_device_activity(core: &Arc<Core>, active: bool) -> Result<(), RpcError> {
    if let Ok(session) = core.signed_in() {
        crate::notifications::set_device_activity(&session, active).await;
    }
    Ok(())
}

#[rpc]
async fn set_presence(
    core: &Arc<Core>,
    presence: PresenceView,
    #[serde(default)] status_message: Option<String>,
    #[serde(default)] keep_status_message: bool,
) -> Result<(), RpcError> {
    core.set_desired_presence(presence);

    let session = core.signed_in()?;
    let client = session.client();
    session
        .publish_presence(status_message, keep_status_message)
        .await
        .or_failed(session.core(), "set_presence")?;

    if let Some(user_id) = client.user_id() {
        session.fetch_presence(vec![user_id.to_owned()]).await;
    }
    Ok(())
}

#[rpc]
fn set_read_receipts(core: &Arc<Core>, public: bool) -> Result<(), RpcError> {
    core.settings
        .private_receipts
        .store(!public, Ordering::Relaxed);
    Ok(())
}

/// Fills in users the presence poll has not pushed yet.
#[rpc]
async fn fetch_presence(core: &Arc<Core>, user_ids: Vec<OwnedUserId>) -> Result<(), RpcError> {
    if let Ok(session) = core.signed_in() {
        session.fetch_presence(user_ids).await;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SearchUserDirectoryOk {
    pub limited: bool,
    pub results: Vec<UserDirectoryEntryView>,
}

#[rpc]
async fn search_user_directory(
    session: &SignedIn,
    term: String,
    #[serde(default)] limit: Option<u32>,
) -> Result<SearchUserDirectoryOk, RpcError> {
    let (limited, mut results) = session.search_user_directory(&term, limit).await?;
    let nicknames = session.core().nicknames();
    for entry in &mut results {
        nicknames.apply_directory_entry(entry);
    }
    Ok(SearchUserDirectoryOk { limited, results })
}

#[rpc]
async fn dismissed_invites(session: &SignedIn) -> Result<Vec<String>, RpcError> {
    Ok(room_id_strings(session.dismissed_invites().await?))
}

#[rpc]
async fn set_invite_dismissed(
    session: &SignedIn,
    room_id: OwnedRoomId,
    dismissed: bool,
) -> Result<Vec<String>, RpcError> {
    Ok(room_id_strings(
        session.set_invite_dismissed(room_id, dismissed).await?,
    ))
}

#[derive(Debug, Serialize)]
#[sable_macros::wire]
pub struct DmSpaceLink {
    pub room_id: String,
    pub space_ids: Vec<String>,
}

fn dm_space_links(
    links: std::collections::BTreeMap<OwnedRoomId, Vec<OwnedRoomId>>,
) -> Vec<DmSpaceLink> {
    links
        .into_iter()
        .map(|(room_id, space_ids)| DmSpaceLink {
            room_id: room_id.into(),
            space_ids: room_id_strings(space_ids),
        })
        .collect()
}

#[rpc]
async fn dm_spaces(session: &SignedIn) -> Result<Vec<DmSpaceLink>, RpcError> {
    Ok(dm_space_links(session.dm_spaces().await?))
}

/// An empty `space_ids` takes the chat out of every space.
#[rpc]
async fn set_dm_spaces(
    session: &SignedIn,
    room_id: OwnedRoomId,
    space_ids: Vec<OwnedRoomId>,
) -> Result<Vec<DmSpaceLink>, RpcError> {
    Ok(dm_space_links(
        session.set_dm_spaces(room_id, space_ids).await?,
    ))
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_space_notifications(
    session: &SignedIn,
) -> Result<SubscribeSpaceNotificationsOk, RpcError> {
    session.subscribe_space_notifications().await
}

/// Answers how many rooms take another mode, spaces not counted.
#[rpc]
async fn set_space_notification(
    session: &SignedIn,
    space_id: OwnedRoomId,
    #[serde(default)] mode: Option<NotificationModeView>,
) -> Result<u32, RpcError> {
    session.set_space_mode(space_id, mode).await
}

/// Drops the room's own mode, for the account default when `exempt` and for its space's
/// mode otherwise.
#[rpc]
async fn set_space_notification_exempt(
    session: &SignedIn,
    room_id: OwnedRoomId,
    exempt: bool,
) -> Result<(), RpcError> {
    session.set_space_exempt(room_id, exempt).await
}

fn room_id_strings(room_ids: Vec<OwnedRoomId>) -> Vec<String> {
    room_ids.into_iter().map(String::from).collect()
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_bookmarks(session: &SignedIn) -> Result<SubscribeBookmarksOk, RpcError> {
    session.subscribe_bookmarks().await
}

#[rpc]
async fn set_bookmark(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    bookmarked: bool,
    now_ms: u64,
) -> Result<bool, RpcError> {
    session
        .set_bookmark(&room_id, &event_id, bookmarked, now_ms)
        .await
}

/// The room's own config when `room_id` is set, the account's otherwise.
#[rpc]
async fn media_preview_config(
    session: &SignedIn,
    #[serde(default)] room_id: Option<OwnedRoomId>,
) -> Result<MediaPreviewConfigView, RpcError> {
    session.media_preview_settings(room_id.as_ref()).await
}

#[rpc]
async fn set_media_preview_config(
    session: &SignedIn,
    params: SetMediaPreviewConfigParams,
) -> Result<MediaPreviewConfigView, RpcError> {
    session.set_media_preview_settings(params).await
}

/// `None` drops the room's own value so the account's applies.
#[rpc]
async fn set_room_media_previews(
    session: &SignedIn,
    room_id: OwnedRoomId,
    media_previews: Option<MediaPreviewsView>,
) -> Result<MediaPreviewConfigView, RpcError> {
    session
        .set_room_media_previews(&room_id, media_previews)
        .await
}

#[rpc]
async fn profile_overrides(session: &SignedIn) -> Result<ProfileOverridesView, RpcError> {
    session.profile_overrides().await
}

#[rpc]
async fn set_profile_override(
    session: &SignedIn,
    params: SetProfileOverrideParams,
) -> Result<ProfileOverridesView, RpcError> {
    session.set_profile_override(&params).await
}

/// `None` when the homeserver does not support MSC4495.
#[rpc]
async fn presence_sharing(core: &Arc<Core>) -> Result<Option<PresenceSharingView>, RpcError> {
    match core.signed_in() {
        Ok(session) => session.presence_sharing().await,
        Err(_) => Ok(None),
    }
}

#[rpc]
async fn edit_presence_sharing(
    session: &SignedIn,
    edit: PresenceSharingEdit,
) -> Result<PresenceSharingView, RpcError> {
    session.edit_presence_sharing(&edit).await
}

/// `None` when the homeserver does not support MSC4532.
#[rpc]
async fn presence_override(core: &Arc<Core>) -> Result<Option<PresenceOverrideView>, RpcError> {
    match core.signed_in() {
        Ok(session) => session.presence_override().await,
        Err(_) => Ok(None),
    }
}

#[rpc]
async fn set_presence_override(
    session: &SignedIn,
    #[serde(rename = "override")] presence_override: PresenceOverrideView,
) -> Result<PresenceOverrideView, RpcError> {
    session.set_presence_override(&presence_override).await
}

#[rpc]
async fn set_thread_pin(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    pinned: bool,
) -> Result<ThreadSidebarView, RpcError> {
    session.set_thread_pin(room_id, event_id, pinned).await
}

#[rpc]
async fn set_thread_dismissed(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    dismissed: bool,
) -> Result<ThreadSidebarView, RpcError> {
    session
        .set_thread_dismissed(room_id, event_id, dismissed)
        .await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::with_ignored_user;
    use crate::test_support::get;

    #[cfg(not(target_family = "wasm"))]
    #[tokio::test]
    async fn mutual_rooms_follows_pagination() {
        use matrix_sdk::ruma::{api::MatrixVersion, user_id};
        use matrix_sdk::test_utils::mocks::MatrixMockServer;
        use wiremock::{ResponseTemplate, matchers::query_param};

        let server = MatrixMockServer::new().await;
        let client = server
            .client_builder()
            .server_versions(vec![MatrixVersion::V1_19])
            .build()
            .await;
        get(&server, "/_matrix/client/v1/mutual_rooms")
            .and(query_param("user_id", "@bob:example.org"))
            .times(2)
            .with(|request: &wiremock::Request| {
                let from = request.url.query_pairs().find(|(key, _)| key == "from");
                let body = match from.as_ref().map(|(_, value)| value.as_ref()) {
                    None => {
                        json!({"count": 2, "joined": ["!first:example.org"], "next_batch": "next"})
                    }
                    Some("next") => json!({"count": 2, "joined": ["!second:example.org"]}),
                    token => panic!("Unexpected pagination token: {token:?}"),
                };
                ResponseTemplate::new(200).set_body_json(body)
            })
            .await;

        let rooms = super::fetch_mutual_rooms(&client, user_id!("@bob:example.org"))
            .await
            .unwrap();
        assert_eq!(
            rooms
                .iter()
                .map(|room| room.room_id.as_str())
                .collect::<Vec<_>>(),
            ["!first:example.org", "!second:example.org"]
        );
    }

    fn keys(content: &serde_json::Value) -> Vec<&str> {
        content["ignored_users"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect()
    }

    #[test]
    fn ignoring_appends_without_sorting() {
        let current = json!({"ignored_users": {"@z:x": {}, "@a:x": {}}});
        let edited = with_ignored_user(Some(current), "@m:x", true).unwrap();
        assert_eq!(keys(&edited), ["@z:x", "@a:x", "@m:x"]);
    }

    #[test]
    fn unignoring_keeps_the_rest_in_order() {
        let current = json!({"ignored_users": {"@z:x": {}, "@a:x": {}, "@m:x": {}, "@b:x": {}}});
        let edited = with_ignored_user(Some(current), "@z:x", false).unwrap();
        assert_eq!(keys(&edited), ["@a:x", "@m:x", "@b:x"]);
    }

    #[test]
    fn a_list_that_already_says_so_is_left_alone() {
        let current = json!({"ignored_users": {"@a:x": {}}});
        assert!(with_ignored_user(Some(current.clone()), "@a:x", true).is_none());
        assert!(with_ignored_user(Some(current), "@b:x", false).is_none());
    }
}
