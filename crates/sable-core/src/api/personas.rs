use std::sync::Arc;

use matrix_sdk::ruma::OwnedRoomId;
use sable_macros::rpc;

use crate::Core;
use crate::SignedIn;
use crate::personas::RoomAssociation;
use crate::protocol::{PersonaCatalogView, PersonaView, RpcError};

pub use crate::personas::{ReorderParams, SaveParams, SetSelectionParams};

domain! {
    list,
    save,
    remove,
    reorder,
    set_selection,
    disable_room,
    account_room,
    backup,
    check_backup,
    restore_backup,
}

#[rpc]
async fn list(
    session: &SignedIn,
    #[serde(default)] stored: bool,
) -> Result<PersonaCatalogView, RpcError> {
    if stored {
        session.stored_personas().await
    } else {
        session.personas().await
    }
}

#[rpc]
async fn save(session: &SignedIn, params: SaveParams) -> Result<Vec<PersonaView>, RpcError> {
    session.save_persona(params).await
}

#[rpc]
async fn remove(session: &SignedIn, id: String) -> Result<Vec<PersonaView>, RpcError> {
    session.remove_persona(&id).await
}

#[rpc]
async fn reorder(session: &SignedIn, params: ReorderParams) -> Result<Vec<PersonaView>, RpcError> {
    session.reorder_personas(params).await
}

#[rpc]
async fn set_selection(session: &SignedIn, params: SetSelectionParams) -> Result<(), RpcError> {
    session.set_persona_selection(params).await
}

#[rpc]
async fn disable_room(session: &SignedIn, room_id: OwnedRoomId) -> Result<(), RpcError> {
    session
        .set_room_association(room_id.as_str(), RoomAssociation::Disabled)
        .await
}

#[rpc]
async fn account_room(session: &SignedIn, room_id: OwnedRoomId) -> Result<(), RpcError> {
    session
        .set_room_association(room_id.as_str(), RoomAssociation::Account)
        .await
}

/// The persona catalog as a backup file's text.
#[rpc]
async fn backup(session: &SignedIn) -> Result<String, RpcError> {
    session.persona_backup().await
}

/// Refuses a file that is not a persona backup, without touching anything.
#[rpc]
fn check_backup(_core: &Arc<Core>, backup: String) -> Result<(), RpcError> {
    Core::check_persona_backup(&backup)
}

/// Replaces the persona catalog with the one in a backup file.
#[rpc]
async fn restore_backup(session: &SignedIn, backup: String) -> Result<(), RpcError> {
    session.restore_persona_backup(&backup).await
}
