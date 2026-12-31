use std::collections::BTreeMap;

use matrix_sdk::ruma::events::room::member::{MembershipState, RoomMemberEventContent};
use matrix_sdk::ruma::{OwnedRoomId, OwnedUserId};
use sable_macros::rpc;

use crate::protocol::{
    MemberLookView, MemberView, MembershipView, PowerLevelLocation, PowerLevelTagView,
    PowerLevelTagsView, PronounView, RoomPermissionsView, RoomPowerLevelsView, RpcError,
};
use crate::{ResultExt, SignedIn, view};

pub use crate::join_requests_view::SubscribeJoinRequestsOk;
pub use crate::member_look::{LookParams, SetLookParams};
pub use crate::member_view::SubscribeOk;
pub use crate::power_levels::{SyncChildPowerLevelsOk, SyncPowerLevelsFromSpaceOk};

domain! {
    list,
    subscribe,
    subscribe_join_requests,
    member,
    permissions,
    power_levels,
    set_power_level,
    sync_power_levels_from_space,
    sync_child_power_levels,
    power_level_tags,
    set_power_level_tag,
    set_user_power_level,
    kick,
    deny_knock,
    ban,
    unban,
    look,
    set_look,
    set_pronouns,
}

/// Keyed by the power level, as JSON object keys are.
pub type PowerLevelTagsOk = BTreeMap<String, PowerLevelTagView>;

fn tags_ok(tags: PowerLevelTagsView) -> PowerLevelTagsOk {
    tags.into_iter()
        .map(|(level, tag)| (level.to_string(), tag))
        .collect()
}

// Returns `None` when the user has no member event in the room.
#[rpc]
async fn member(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
) -> Result<Option<MemberView>, RpcError> {
    let room = session.room(&room_id)?;
    let member = room
        .get_member(&user_id)
        .await
        .or_failed(session.core(), "room_member")?;
    Ok(member.map(|member| view::member_view(&member, &session.core().nicknames())))
}

#[rpc]
async fn list(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] memberships: Vec<MembershipView>,
) -> Result<Vec<MemberView>, RpcError> {
    session.list_members(&room_id, &memberships).await
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe(session: &SignedIn, room_id: OwnedRoomId) -> Result<SubscribeOk, RpcError> {
    session.subscribe_members(room_id).await
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_join_requests(session: &SignedIn) -> Result<SubscribeJoinRequestsOk, RpcError> {
    session.subscribe_join_requests().await
}

#[rpc]
async fn permissions(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<RoomPermissionsView, RpcError> {
    session.room_permissions(&room_id).await
}

#[rpc]
async fn power_levels(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<RoomPowerLevelsView, RpcError> {
    let room = session.room(&room_id)?;
    let power_levels = session
        .core()
        .with_open_stores(async || room.power_levels_or_default().await)
        .await;

    Ok(view::room_power_levels(&power_levels))
}

/// `levels` is what the reader is editing; the store lags our own writes.
#[rpc]
async fn set_power_level(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] levels: Option<RoomPowerLevelsView>,
    location: PowerLevelLocation,
    level: i64,
) -> Result<RoomPowerLevelsView, RpcError> {
    session
        .set_power_level(room_id, levels, &location, level)
        .await
}

/// Copies the space's moderation and settings levels, and its role names,
/// as far as our own level allows.
#[rpc]
async fn sync_power_levels_from_space(
    session: &SignedIn,
    room_id: OwnedRoomId,
    space_id: OwnedRoomId,
    #[serde(default)] levels: Option<RoomPowerLevelsView>,
) -> Result<SyncPowerLevelsFromSpaceOk, RpcError> {
    session
        .sync_power_levels_from_space(room_id, space_id, levels)
        .await
}

#[rpc]
async fn sync_child_power_levels(
    session: &SignedIn,
    space_id: OwnedRoomId,
    child_ids: Vec<OwnedRoomId>,
) -> Result<SyncChildPowerLevelsOk, RpcError> {
    session.sync_child_power_levels(space_id, &child_ids).await
}

#[rpc]
async fn power_level_tags(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<PowerLevelTagsOk, RpcError> {
    session.power_level_tags(&room_id).await.map(tags_ok)
}

/// No tag removes the role at that level.
#[rpc]
async fn set_power_level_tag(
    session: &SignedIn,
    room_id: OwnedRoomId,
    level: i64,
    #[serde(default)] tag: Option<PowerLevelTagView>,
) -> Result<PowerLevelTagsOk, RpcError> {
    session
        .set_power_level_tag(room_id, level, tag.as_ref())
        .await
        .map(tags_ok)
}

/// Lowering our own cannot be undone. The level to raise it is gone.
#[rpc]
async fn set_user_power_level(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
    power_level: i32,
) -> Result<(), RpcError> {
    session
        .set_member_power_level(&room_id, &user_id, power_level)
        .await?;
    session.signal(crate::member_view::MemberSignal::PowerLevelSet {
        room_id,
        user_id,
        level: power_level.into(),
    });

    Ok(())
}

// Returns how many of their messages this client redacted itself.
#[rpc]
async fn kick(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
    #[serde(default)] reason: Option<String>,
    /// MSC4293: also remove everything they sent since they joined.
    #[serde(default)]
    redact_events: bool,
) -> Result<u32, RpcError> {
    let room = session.room(&room_id)?;
    if !redact_events {
        room.kick_user(&user_id, reason.as_deref())
            .await
            .or_failed(session.core(), "kick_user")?;
        return Ok(0);
    }
    session
        .remove_redacting_events(&room, &user_id, reason.as_deref(), false)
        .await
}

/// Refuses a knock with a `leave` membership; homeservers refuse to kick
/// a user who only knocked.
#[rpc]
async fn deny_knock(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
) -> Result<(), RpcError> {
    session
        .send_state(
            room_id,
            "m.room.member",
            user_id.as_str(),
            &RoomMemberEventContent::new(MembershipState::Leave),
        )
        .await?;
    Ok(())
}

/// Also removes them from the room.
// Returns how many of their messages this client redacted itself.
#[rpc]
async fn ban(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
    #[serde(default)] reason: Option<String>,
    /// MSC4293: also remove everything they sent since they joined.
    #[serde(default)]
    redact_events: bool,
) -> Result<u32, RpcError> {
    let room = session.room(&room_id)?;
    if !redact_events {
        room.ban_user(&user_id, reason.as_deref())
            .await
            .or_failed(session.core(), "ban_user")?;
        return Ok(0);
    }
    session
        .remove_redacting_events(&room, &user_id, reason.as_deref(), true)
        .await
}

#[rpc]
async fn unban(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
    #[serde(default)] reason: Option<String>,
) -> Result<(), RpcError> {
    session
        .room(&room_id)?
        .unban_user(&user_id, reason.as_deref())
        .await
        .or_failed(session.core(), "unban_user")?;

    Ok(())
}

#[rpc]
async fn look(session: &SignedIn, params: LookParams) -> Result<MemberLookView, RpcError> {
    session.member_look(params).await
}

#[rpc]
async fn set_look(session: &SignedIn, params: SetLookParams) -> Result<(), RpcError> {
    session.set_member_look(&params).await
}

#[rpc]
async fn set_pronouns(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] in_parent_space: bool,
    pronouns: Vec<PronounView>,
) -> Result<(), RpcError> {
    session
        .set_pronouns(room_id, in_parent_space, &pronouns)
        .await
}
