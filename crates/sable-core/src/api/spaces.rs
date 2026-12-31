use matrix_sdk::ruma::{OwnedRoomId, RoomId};
use sable_macros::rpc;

use crate::protocol::{RpcCode, RpcError, SidebarItemView, SpaceParentView};
use crate::{ResultExt, SignedIn, view};

pub use crate::rooms::HierarchyOk;

domain! {
    add,
    set_child_order,
    set_child_suggested,
    hierarchy,
    remove,
    sidebar,
    set_sidebar,
    set_avatar_override,
    room_has_space_parent,
    unjoined_space_parents,
}

#[rpc]
async fn add(
    session: &SignedIn,
    space_id: OwnedRoomId,
    room_id: OwnedRoomId,
    #[serde(default)] suggested: Option<bool>,
) -> Result<(), RpcError> {
    session.add_to_space(&space_id, &room_id, suggested).await
}

#[rpc]
async fn set_child_order(
    session: &SignedIn,
    space_id: OwnedRoomId,
    room_id: OwnedRoomId,
    #[serde(default)] order: Option<String>,
    #[serde(default)] via: Option<Vec<String>>,
) -> Result<(), RpcError> {
    session
        .set_space_child_order(&space_id, &room_id, order, via)
        .await
}

#[rpc]
async fn set_child_suggested(
    session: &SignedIn,
    space_id: OwnedRoomId,
    room_id: OwnedRoomId,
    suggested: bool,
    #[serde(default)] via: Option<Vec<String>>,
) -> Result<(), RpcError> {
    session
        .set_space_child_suggested(&space_id, &room_id, suggested, via)
        .await
}

#[rpc(ends_with_session)]
async fn hierarchy(
    session: &SignedIn,
    space_id: OwnedRoomId,
    #[serde(default)] from: Option<String>,
) -> Result<HierarchyOk, RpcError> {
    session.space_hierarchy(&space_id, from).await
}

#[rpc]
async fn remove(
    session: &SignedIn,
    space_id: OwnedRoomId,
    room_id: OwnedRoomId,
) -> Result<(), RpcError> {
    // The spec delists by omitting `via`. The typed content has it
    // non-optional and would send `{"via": []}`, a valid array.
    let space = session.room(&space_id)?;
    session.refuse_private_child(&space, &room_id).await?;
    space
        .send_state_event_raw(
            "m.space.child",
            room_id.as_str(),
            serde_json::Value::Object(serde_json::Map::new()),
        )
        .await
        .or_failed(session.core(), "remove_from_space")?;
    session.clear_parent(&space_id, &room_id).await;
    Ok(())
}

#[rpc]
async fn sidebar(session: &SignedIn) -> Result<Vec<SidebarItemView>, RpcError> {
    session.space_sidebar().await
}

#[rpc]
async fn set_sidebar(session: &SignedIn, items: Vec<SidebarItemView>) -> Result<(), RpcError> {
    if sable_model::sidebar::layout_space_ids(&items)
        .iter()
        .any(|room_id| RoomId::parse(room_id).is_err())
    {
        return Err(RpcCode::UnknownRoom.into());
    }
    session.set_space_sidebar(&items).await
}

#[rpc]
async fn set_avatar_override(
    session: &SignedIn,
    room_id: OwnedRoomId,
    url: Option<String>,
) -> Result<(), RpcError> {
    session.set_avatar_override(&room_id, url.as_deref()).await
}

#[rpc]
async fn room_has_space_parent(session: &SignedIn, room_id: OwnedRoomId) -> Result<bool, RpcError> {
    let client = session.client();
    let room = session.room(&room_id)?;
    Ok(!view::restricted_parents(client, &room).await.is_empty())
}

#[rpc]
async fn unjoined_space_parents(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<Vec<SpaceParentView>, RpcError> {
    let client = session.client();
    let room = session.room(&room_id)?;
    Ok(crate::cosmetics::unjoined_space_parents(session.core(), client, &room).await)
}
