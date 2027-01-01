use std::sync::Arc;

use matrix_calls::slot::{LEGACY_SLOT_ID, LEGACY_SLOT_TYPE, SLOT_ID, SLOT_TYPE};
use matrix_sdk::ruma::api::client::discovery::get_capabilities;
use matrix_sdk::ruma::api::client::discovery::get_capabilities::v3::RoomVersionStability;
use matrix_sdk::ruma::api::client::membership::invite_user::{
    self,
    v3::{InvitationRecipient, InviteUserId},
};
use matrix_sdk::ruma::api::client::room::Visibility;
use matrix_sdk::ruma::api::client::room::aliases;
use matrix_sdk::ruma::api::client::room::create_room::{self, v3::RoomPreset};
use matrix_sdk::ruma::api::client::room::upgrade_room;
use matrix_sdk::ruma::events::room::encryption::RoomEncryptionEventContent;
use matrix_sdk::ruma::events::space::parent::SpaceParentEventContent;
use matrix_sdk::ruma::events::tag::{TagInfo, TagName};
use matrix_sdk::ruma::events::{AnyInitialStateEvent, InitialStateEvent};
use matrix_sdk::ruma::room::RoomType;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{OwnedRoomId, OwnedUserId, RoomAliasId, RoomVersionId};
use sable_macros::rpc;
use serde::Serialize;

use super::SessionHandler;
use crate::media::is_not_found;
use crate::protocol::{
    InviteHistoryView, JoinRuleView, PresenceHintView, PresencePromptView, RoomAttachmentKind,
    RoomAttachmentView, RoomCosmeticsView, RoomListItemView, RoomOpenView, RoomPreviewView,
    RoomTag, RoomVersionView, RoomVersionsView, RpcError, ShareHistoryView, TaskKind,
};
use crate::room_settings::StateEventOut;
use crate::room_settings::join_rule_content;
use crate::room_settings::voice_power_level_override;
use crate::search::MAX_SEARCH_RESULTS;
use crate::{Core, ResultExt, SignedIn, power_levels, view};

pub use crate::messages::ReportParams;
pub use crate::protocol::RoomKind;
pub use crate::rooms::{DirectoryRoomType, PublicRoomsOk, PublicRoomsParams};

domain! {
    open,
    presence_prompt,
    answer_presence_prompt,
    list_item,
    preview,
    join,
    knock,
    via_servers,
    upgrade_servers,
    leave,
    invite,
    create,
    create_dm,
    versions,
    upgrade,
    public_rooms,
    directory_visibility,
    set_directory_visibility,
    aliases,
    create_alias,
    delete_alias,
    canonical_alias,
    set_canonical_alias,
    set_tombstone,
    report,
    set_tag,
    attachments,
    cosmetics,
}

#[rpc]
async fn open(session: &SignedIn, room_id: OwnedRoomId) -> Result<RoomOpenView, RpcError> {
    let (access, power_level_tags, widgets, pinned_event_ids) = futures_util::join!(
        session.room_access(&room_id),
        session.room_state_event_content(
            room_id.clone(),
            power_levels::TAGS_EVENT.to_owned(),
            String::new(),
        ),
        session.room_state_events(&room_id, crate::widgets::WIDGET_STATE_TYPE),
        session.pinned_events(&room_id),
    );
    if pinned_event_ids.as_ref().is_ok_and(|ids| !ids.is_empty()) {
        session.watch_pinned(&room_id).await;
    }
    let predecessor = session
        .room(&room_id)
        .ok()
        .and_then(|room| crate::room_view::predecessor(&room));
    let (permissions, power_levels) = access?;
    Ok(RoomOpenView {
        permissions,
        power_levels,
        power_level_tags: power_levels::parse_tags(
            power_level_tags
                .unwrap_or_else(|error| {
                    tracing::warn!(?error, "power level tags unavailable");
                    None
                })
                .as_ref(),
        ),
        widgets: widgets.unwrap_or_else(|error| {
            tracing::warn!(?error, "widgets unavailable");
            Vec::new()
        }),
        pinned_event_ids: pinned_event_ids.unwrap_or_else(|error| {
            tracing::warn!(?error, "pinned events unavailable");
            Vec::new()
        }),
        predecessor,
    })
}

#[rpc]
async fn list_item(session: &SignedIn, room_id: OwnedRoomId) -> Result<RoomListItemView, RpcError> {
    let room = session.room(&room_id)?;
    let rules = session.push_rules().await?.snapshot();
    Ok(crate::room_view::listless_room_list_item(room, &rules, &session.core().nicknames()).await)
}

/// Accepting an invite is `JoinRoom`, declining it `LeaveRoom`.
///
/// Describes a room this account has not joined, so a link to one can be
/// shown before committing to the join.
#[rpc]
async fn preview(
    session: &SignedIn,
    /// A room id or an alias, as `JoinRoom` takes.
    address: String,
    /// Servers to try when the id is not resolvable on ours, or empty.
    via: Vec<String>,
) -> Result<RoomPreviewView, RpcError> {
    session.room_preview(&address, &via).await
}

// Returns the room id, since the caller may have joined by alias.
#[rpc]
async fn join(
    session: &SignedIn,
    /// A room id or an alias. A pasted address could be either.
    address: String,
    /// Servers to try when the id is not resolvable on ours, or empty.
    via: Vec<String>,
) -> Result<String, RpcError> {
    let kind = TaskKind::Join {
        address: address.clone(),
    };
    let room_id = session
        .task_list()
        .track(kind, session.join_room(&address, &via))
        .await?;
    session.follow_presence_upgrade(&room_id).await;
    Ok(room_id.to_string())
}

#[rpc]
async fn presence_prompt(
    core: &Arc<Core>,
    room_id: OwnedRoomId,
) -> Result<Option<PresencePromptView>, RpcError> {
    match core.signed_in() {
        Ok(session) => session.presence_prompt(&room_id).await,
        Err(_) => Ok(None),
    }
}

#[rpc]
async fn answer_presence_prompt(
    session: &SignedIn,
    prompt: PresencePromptView,
    share: bool,
) -> Result<(), RpcError> {
    session.answer_presence_prompt(prompt, share).await
}

/// Asks to be let into a `knock` room. A separate endpoint from joining, and
/// the only one that works when the join rule is `knock`.
#[rpc]
async fn knock(
    session: &SignedIn,
    address: String,
    via: Vec<String>,
    #[serde(default)] reason: Option<String>,
) -> Result<String, RpcError> {
    session
        .knock_room(&address, &via, reason)
        .await
        .map(|room_id| room_id.to_string())
}

/// The servers to advertise in a permalink to this room, per the routing
/// rules in the spec appendices. Empty when the room has a canonical alias,
/// which is routable on its own.
#[rpc]
async fn via_servers(session: &SignedIn, room_id: OwnedRoomId) -> Result<Vec<String>, RpcError> {
    let room = session.room(&room_id)?;
    Ok(crate::routing::Route::of(&room)
        .await
        .map(|route| route.to_strings())
        .unwrap_or_default())
}

/// The servers to join a tombstoned room's successor through. Not for links.
#[rpc]
async fn upgrade_servers(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<Vec<String>, RpcError> {
    let room = session.room(&room_id)?;
    Ok(crate::routing::upgrade_servers(&room)
        .await
        .iter()
        .map(ToString::to_string)
        .collect())
}

#[rpc]
async fn leave(session: &SignedIn, room_id: OwnedRoomId) -> Result<(), RpcError> {
    session
        .room(&room_id)?
        .leave()
        .await
        .or_failed(session.core(), "leave_room")?;

    // Keeping it would hand a stale timeline back on rejoin.
    let removed = session.state().timelines.rooms.lock().remove(&room_id);
    drop(removed);

    Ok(())
}

#[rpc]
async fn invite(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
) -> Result<InviteHistoryView, RpcError> {
    let room = session.room(&room_id)?;
    // MSC4268 sends the keys ahead of the invite. `invite_user_by_id`
    // gives up on the invite when that fails, so both steps happen here.
    let history = match super::encryption::share_room_history(session, &room, &user_id, true).await
    {
        Ok(ShareHistoryView::Shared) => InviteHistoryView::Shared,
        Ok(_) => InviteHistoryView::NotShared,
        // `share_room_history` has reported the error.
        Err(_) => InviteHistoryView::Failed,
    };
    let recipient = InvitationRecipient::UserId(InviteUserId::new(user_id));
    room.client()
        .send(invite_user::v3::Request::new(room_id, recipient))
        .await
        .or_failed(session.core(), "invite_user")?;
    // The next send reloads the members, so the invitee gets its key.
    room.mark_members_missing();

    Ok(history)
}

#[sable_macros::wire(params)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent createRoom flags from the wire"
)]
pub struct CreateParams {
    #[serde(default)]
    pub name: Option<String>,
    pub topic: Option<String>,
    pub kind: RoomKind,
    /// Published in the directory, joinable by link.
    pub public: bool,
    /// Ignored for a space or a public room.
    pub encrypted: bool,
    pub invite: Vec<OwnedUserId>,
    #[serde(default)]
    pub additional_creators: Vec<OwnedUserId>,
    /// Adds an `m.space.child` edge from this space.
    #[serde(default)]
    pub parent_space: Option<OwnedRoomId>,
    pub alias: Option<String>,
    pub room_version: Option<String>,
    #[serde(default)]
    pub join_rule: Option<JoinRuleView>,
    pub federate: bool,
    #[serde(default)]
    pub is_direct: bool,
    #[serde(default)]
    pub predecessor: Option<OwnedRoomId>,
}

/// `room_version` is left out so the server applies the top-level
/// `room_version` or its default; some servers keep a value sent here.
fn creation_content(
    room_type: Option<RoomType>,
    federate: bool,
    predecessor: Option<OwnedRoomId>,
    additional_creators: &[OwnedUserId],
) -> serde_json::Value {
    let mut creation = serde_json::Map::new();
    if let Some(room_type) = room_type {
        creation.insert("type".into(), room_type.to_string().into());
    }
    creation.insert("m.federate".into(), federate.into());
    if let Some(room_id) = predecessor {
        creation.insert(
            "predecessor".into(),
            serde_json::json!({ "room_id": room_id }),
        );
    }
    if !additional_creators.is_empty() {
        creation.insert(
            "additional_creators".into(),
            serde_json::json!(additional_creators),
        );
    }
    creation.into()
}

async fn canonical_parent(
    client: &matrix_sdk::Client,
    space_id: Option<&OwnedRoomId>,
) -> Option<Raw<AnyInitialStateEvent>> {
    let space_id = space_id?;
    let via = match client.get_room(space_id) {
        Some(space) => crate::routing::Route::cached(&space)
            .await
            .map(crate::routing::Route::into_servers)
            .unwrap_or_default(),
        None => Vec::new(),
    };
    let mut parent = SpaceParentEventContent::new(via);
    parent.canonical = true;
    Some(InitialStateEvent::new(space_id.clone(), parent).to_raw_any())
}

fn configure_voice_room(
    request: &mut create_room::v3::Request,
    core: &Core,
) -> Result<(), RpcError> {
    // The override is a shallow merge: naming `events` drops the
    // server's default map, so it is re-stated.
    request.power_level_content_override = Some(
        Raw::new(&voice_power_level_override())
            .or_failed(core, "create_room_call_power_levels")?
            .cast_unchecked(),
    );
    request.initial_state.push(
        Raw::new(&StateEventOut {
            kind: view::CALL_TYPE,
            state_key: "",
            content: crate::room_settings::EmptyContent {},
        })
        .or_failed(core, "create_room_call_state")?
        .cast_unchecked(),
    );
    Ok(())
}

fn call_slots(encrypted: bool, core: &Core) -> Result<Vec<Raw<AnyInitialStateEvent>>, RpcError> {
    [(SLOT_TYPE, SLOT_ID), (LEGACY_SLOT_TYPE, LEGACY_SLOT_ID)]
        .into_iter()
        .map(|(kind, state_key)| {
            Ok(Raw::new(&StateEventOut {
                kind,
                state_key,
                content: matrix_calls::room_slot::OpenSlot::new(encrypted),
            })
            .or_failed(core, "create_room_call_slot")?
            .cast_unchecked())
        })
        .collect()
}

fn configure_calls(
    request: &mut create_room::v3::Request,
    kind: RoomKind,
    public: bool,
    encrypted: bool,
    core: &Core,
) -> Result<(), RpcError> {
    if matches!(kind, RoomKind::Voice) {
        configure_voice_room(request, core)?;
    }
    if matches!(kind, RoomKind::Voice) || (matches!(kind, RoomKind::Text) && !public) {
        request.initial_state.extend(call_slots(encrypted, core)?);
    }
    Ok(())
}

impl SessionHandler for CreateParams {
    type Ok = String;

    async fn run(self, session: &SignedIn) -> Result<String, RpcError> {
        let core = session.core();
        let client = session.client();
        let mut request = create_room::v3::Request::new();
        request.name = self.name;
        if let Some(topic) = self.topic.as_deref() {
            request.initial_state.push(
                InitialStateEvent::with_empty_state_key(super::room_state::topic_content(topic))
                    .to_raw_any(),
            );
        }
        request.invite = self.invite;
        request.is_direct = self.is_direct;
        for creator in &self.additional_creators {
            if !request.invite.contains(creator) {
                request.invite.push(creator.clone());
            }
        }
        request.room_alias_name = self.alias;
        request.room_version = self
            .room_version
            .map(RoomVersionId::try_from)
            .transpose()
            .or_failed(core, "create_room_room_version")?;
        request.visibility = if self.public {
            Visibility::Public
        } else {
            Visibility::Private
        };
        request.preset = Some(if self.public {
            RoomPreset::PublicChat
        } else {
            RoomPreset::PrivateChat
        });
        if let Some(hint) = session
            .presence_hint_initial_state(if self.public {
                PresenceHintView::Forbid
            } else {
                PresenceHintView::Suggest
            })
            .await
        {
            request.initial_state.push(hint);
        }

        let room_type = self.kind.as_room_type();
        if room_type.is_some()
            || !self.federate
            || self.predecessor.is_some()
            || !self.additional_creators.is_empty()
        {
            let creation = creation_content(
                room_type,
                self.federate,
                self.predecessor,
                &self.additional_creators,
            );
            request.creation_content = Some(
                Raw::new(&creation)
                    .or_failed(core, "create_room_creation_content")?
                    .cast_unchecked(),
            );
        }

        if let Some(rule) = join_rule_content(self.join_rule, self.parent_space.as_deref()) {
            request.initial_state.push(rule.to_raw_any());
        }

        if let Some(rules) = session
            .delegated_rules_state(self.parent_space.as_ref())
            .await
        {
            request.initial_state.push(rules);
        }
        request
            .initial_state
            .extend(canonical_parent(client, self.parent_space.as_ref()).await);

        // Anyone can join and read a public room, so encryption only
        // breaks previews.
        let encrypted = self.encrypted && !self.public;
        configure_calls(&mut request, self.kind, self.public, encrypted, core)?;

        if encrypted {
            request.initial_state.push(
                InitialStateEvent::with_empty_state_key(
                    RoomEncryptionEventContent::with_recommended_defaults(),
                )
                .to_raw_any(),
            );
        }

        let room = client
            .create_room(request)
            .await
            .or_failed(core, "create_room")?;

        if matches!(self.kind, RoomKind::Calendar)
            && let Err(error) = session.calendar_id(&room).await
        {
            tracing::warn!(?error, "calendar setup failed");
        }

        if let Some(space_id) = self.parent_space {
            session
                .add_to_space(&space_id, room.room_id(), None)
                .await?;
        }

        Ok(room.room_id().to_string())
    }
}

#[rpc]
async fn create_dm(
    session: &SignedIn,
    user_id: OwnedUserId,
    #[serde(default)] encrypted: Option<bool>,
    /// Whether a DM created because none matched is encrypted, when `encrypted` leaves it open.
    encrypt_new: bool,
) -> Result<String, RpcError> {
    let client = session.client();
    let existing = client.get_dm_rooms(&user_id).find(|room| {
        !room.is_tombstoned()
            && room.direct_targets_length() <= 1
            && encrypted.is_none_or(|wanted| room.encryption_state().is_encrypted() == wanted)
    });
    let room = if let Some(room) = existing {
        room
    } else {
        let own = client.user_id() == Some(&*user_id);
        if !own
            && let Err(error) = client.account().fetch_user_profile_of(&user_id).await
            && is_not_found(&error)
        {
            return Err(session.core().rpc_error("create_dm_profile", &error));
        }
        let mut request = create_room::v3::Request::new();
        // The sender already creates the room, and may not be listed again.
        if !own {
            request.creation_content = Some(
                Raw::new(&serde_json::json!({ "additional_creators": [&user_id] }))
                    .or_failed(session.core(), "create_dm_creation_content")?
                    .cast_unchecked(),
            );
            request.invite = vec![user_id.clone()];
        }
        request.is_direct = true;
        request.preset = Some(RoomPreset::TrustedPrivateChat);
        let encrypted = encrypted.unwrap_or(encrypt_new);
        request
            .initial_state
            .extend(call_slots(encrypted, session.core())?);
        if encrypted {
            request.initial_state.push(
                InitialStateEvent::with_empty_state_key(
                    RoomEncryptionEventContent::with_recommended_defaults(),
                )
                .to_raw_any(),
            );
        }
        if let Some(hint) = session
            .presence_hint_initial_state(PresenceHintView::Suggest)
            .await
        {
            request.initial_state.push(hint);
        }
        let room = client
            .create_room(request)
            .await
            .or_failed(session.core(), "create_dm")?;
        // The SDK marks a direct room only from its invitees.
        if own {
            client
                .account()
                .mark_as_dm(room.room_id(), &[user_id])
                .await
                .or_failed(session.core(), "create_dm_mark")?;
        }
        room
    };

    Ok(room.room_id().to_string())
}

#[rpc]
async fn versions(session: &SignedIn) -> Result<RoomVersionsView, RpcError> {
    let response = session
        .client()
        .send(get_capabilities::v3::Request::new())
        .await
        .or_failed(session.core(), "room_versions")?;

    let versions = response.capabilities.room_versions;
    let mut available: Vec<RoomVersionView> = versions
        .available
        .into_iter()
        .map(|(id, stability)| RoomVersionView {
            id: id.to_string(),
            stable: stability == RoomVersionStability::Stable,
        })
        .collect();
    available.sort_by(|a, b| {
        b.id.parse::<u32>()
            .ok()
            .cmp(&a.id.parse::<u32>().ok())
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(RoomVersionsView {
        default: versions.default.to_string(),
        available,
    })
}

#[rpc]
async fn upgrade(
    session: &SignedIn,
    room_id: OwnedRoomId,
    new_version: String,
    additional_creators: Vec<OwnedUserId>,
) -> Result<String, RpcError> {
    let mut request = upgrade_room::v3::Request::new(
        room_id,
        RoomVersionId::try_from(new_version).or_failed(session.core(), "upgrade_room")?,
    );
    request.additional_creators = additional_creators;

    let client = session.client();
    let old_room = request.room_id.clone();
    let response = client
        .send(request)
        .await
        .or_failed(session.core(), "upgrade_room")?;
    session
        .core()
        .copy_room_packs(client, &old_room, &response.replacement_room)
        .await;
    session
        .carry_space_links(&old_room, &response.replacement_room)
        .await;
    session
        .copy_presence_hint(&old_room, &response.replacement_room)
        .await;
    session
        .carry_presence_sharing(&old_room, &response.replacement_room)
        .await;

    Ok(response.replacement_room.to_string())
}

#[rpc(ends_with_session)]
async fn public_rooms(
    session: &SignedIn,
    params: PublicRoomsParams,
) -> Result<PublicRoomsOk, RpcError> {
    session.public_rooms(params).await
}

#[rpc]
async fn directory_visibility(session: &SignedIn, room_id: OwnedRoomId) -> Result<bool, RpcError> {
    let visibility = session
        .room(&room_id)?
        .privacy_settings()
        .get_room_visibility()
        .await
        .or_failed(session.core(), "room_directory_visibility")?;

    Ok(visibility == Visibility::Public)
}

#[rpc]
async fn set_directory_visibility(
    session: &SignedIn,
    room_id: OwnedRoomId,
    public: bool,
) -> Result<(), RpcError> {
    let visibility = if public {
        Visibility::Public
    } else {
        Visibility::Private
    };

    session
        .room(&room_id)?
        .privacy_settings()
        .update_room_visibility(visibility)
        .await
        .or_failed(session.core(), "set_room_directory_visibility")?;

    Ok(())
}

#[rpc]
async fn aliases(session: &SignedIn, room_id: OwnedRoomId) -> Result<Vec<String>, RpcError> {
    let response = session
        .client()
        .send(aliases::v3::Request::new(room_id))
        .await
        .or_failed(session.core(), "room_aliases")?;

    Ok(response
        .aliases
        .into_iter()
        .map(|alias| alias.to_string())
        .collect())
}

#[rpc]
async fn create_alias(
    session: &SignedIn,
    room_id: OwnedRoomId,
    alias: String,
) -> Result<(), RpcError> {
    let alias = RoomAliasId::parse(alias).or_failed(session.core(), "create_room_alias")?;

    session
        .client()
        .create_room_alias(&alias, &room_id)
        .await
        .or_failed(session.core(), "create_room_alias")?;

    Ok(())
}

#[rpc]
async fn delete_alias(session: &SignedIn, alias: String) -> Result<(), RpcError> {
    let alias = RoomAliasId::parse(alias).or_failed(session.core(), "delete_room_alias")?;

    session
        .client()
        .remove_room_alias(&alias)
        .await
        .or_failed(session.core(), "delete_room_alias")?;

    Ok(())
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct CanonicalAliasOk {
    pub alias: Option<String>,
    pub alt_aliases: Vec<String>,
}

#[rpc]
async fn canonical_alias(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<CanonicalAliasOk, RpcError> {
    let (alias, alt_aliases) = session.canonical_alias(&room_id).await?;
    Ok(CanonicalAliasOk { alias, alt_aliases })
}

#[rpc]
async fn set_canonical_alias(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] alias: Option<String>,
    alt_aliases: Vec<String>,
) -> Result<CanonicalAliasOk, RpcError> {
    let (alias, alt_aliases) = session
        .set_canonical_alias(room_id, alias.as_deref(), &alt_aliases)
        .await?;
    Ok(CanonicalAliasOk { alias, alt_aliases })
}

/// Points readers of this room at `replacement_room` without upgrading it.
#[rpc]
async fn set_tombstone(
    session: &SignedIn,
    room_id: OwnedRoomId,
    replacement_room: OwnedRoomId,
    body: String,
) -> Result<(), RpcError> {
    session
        .set_tombstone(room_id, &replacement_room, &body)
        .await
}

#[rpc]
async fn report(session: &SignedIn, params: ReportParams) -> Result<(), RpcError> {
    session.report_room(params).await
}

#[rpc]
async fn set_tag(
    session: &SignedIn,
    room_id: OwnedRoomId,
    tag: RoomTag,
    /// False removes it.
    set: bool,
) -> Result<(), RpcError> {
    let room = session.room(&room_id)?;
    let name = match tag {
        RoomTag::Favourite => TagName::Favorite,
    };

    if set {
        room.set_tag(name, TagInfo::new())
            .await
            .or_failed(session.core(), "set_room_tag")?;
    } else {
        room.remove_tag(name)
            .await
            .or_failed(session.core(), "remove_room_tag")?;
    }

    Ok(())
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct AttachmentsOk {
    pub items: Vec<RoomAttachmentView>,
    pub next_batch: Option<String>,
}

#[rpc]
async fn attachments(
    session: &SignedIn,
    room_id: OwnedRoomId,
    kind: RoomAttachmentKind,
    limit: u32,
    #[serde(default)] from: Option<String>,
) -> Result<AttachmentsOk, RpcError> {
    let (items, next_batch) = session
        .room_attachments(
            &room_id,
            kind,
            (limit as usize).min(MAX_SEARCH_RESULTS),
            from.as_deref(),
        )
        .await?;
    Ok(AttachmentsOk { items, next_batch })
}

#[rpc]
async fn cosmetics(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] space_id: Option<OwnedRoomId>,
) -> Result<RoomCosmeticsView, RpcError> {
    session.room_cosmetics(&room_id, space_id).await
}

#[cfg(test)]
mod creation_content_tests {
    use super::*;

    #[test]
    fn omits_room_version() {
        let value = creation_content(None, false, None, &[]);
        assert_eq!(value, serde_json::json!({ "m.federate": false }));
    }

    #[test]
    fn carries_type_and_predecessor() {
        let room_id = OwnedRoomId::try_from("!old:example.org").unwrap();
        let value = creation_content(Some(RoomType::Space), true, Some(room_id), &[]);
        assert_eq!(
            value,
            serde_json::json!({
                "type": "m.space",
                "m.federate": true,
                "predecessor": { "room_id": "!old:example.org" },
            })
        );
    }
}
