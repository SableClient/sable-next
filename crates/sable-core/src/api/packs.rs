use matrix_sdk::ruma::OwnedRoomId;
use sable_macros::rpc;

use crate::SignedIn;
use crate::protocol::{
    ImagePackView, PackAddressView, PackDraftView, PackImageDraftView, RpcError,
};

pub use crate::image_packs::ListOk;
pub use crate::pack_edits::PackTargetView;
pub use crate::packs_view::SubscribeOk;

domain! {
    subscribe,
    list,
    list_all,
    save,
    create_room_pack,
    delete_room_pack,
    convert_legacy,
    remove_legacy,
    add_account_images,
    subscriptions,
    set_subscriptions,
}

/// Lists the packs of every room without a `room_id`. Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe(
    session: &SignedIn,
    #[serde(default)] room_id: Option<OwnedRoomId>,
) -> Result<SubscribeOk, RpcError> {
    session.subscribe_packs(room_id).await
}

#[rpc]
async fn list(session: &SignedIn, room_id: OwnedRoomId) -> Result<ListOk, RpcError> {
    session.image_packs(room_id, false).await
}

#[rpc]
async fn list_all(session: &SignedIn) -> Result<Vec<ImagePackView>, RpcError> {
    session.all_image_packs().await
}

#[rpc]
async fn save(
    session: &SignedIn,
    target: PackTargetView,
    draft: PackDraftView,
) -> Result<(), RpcError> {
    session.save_image_pack(target, &draft).await
}

/// The state key is derived from the name and kept unique in the room.
#[rpc]
async fn create_room_pack(
    session: &SignedIn,
    room_id: OwnedRoomId,
    name: String,
) -> Result<String, RpcError> {
    session.create_room_image_pack(room_id, &name).await
}

/// Clears the legacy copy too, or the pack would come back from it.
#[rpc]
async fn delete_room_pack(
    session: &SignedIn,
    room_id: OwnedRoomId,
    state_key: String,
) -> Result<(), RpcError> {
    session.delete_room_image_pack(room_id, &state_key).await
}

#[rpc]
async fn convert_legacy(
    session: &SignedIn,
    room_id: OwnedRoomId,
    state_keys: Vec<String>,
) -> Result<(), RpcError> {
    session
        .convert_legacy_image_packs(&room_id, &state_keys)
        .await
}

#[rpc]
async fn remove_legacy(
    session: &SignedIn,
    room_id: OwnedRoomId,
    state_keys: Vec<String>,
) -> Result<(), RpcError> {
    session
        .remove_legacy_image_packs(&room_id, &state_keys)
        .await
}

/// Merges into the account pack, renaming a shortcode that is taken.
#[rpc]
async fn add_account_images(
    session: &SignedIn,
    images: Vec<PackImageDraftView>,
) -> Result<(), RpcError> {
    session.add_account_pack_images(&images).await
}

#[rpc]
async fn subscriptions(session: &SignedIn) -> Result<Vec<PackAddressView>, RpcError> {
    session.pack_subscriptions().await
}

#[rpc]
async fn set_subscriptions(
    session: &SignedIn,
    added: Vec<PackAddressView>,
    removed: Vec<PackAddressView>,
) -> Result<Vec<PackAddressView>, RpcError> {
    session.set_pack_subscriptions(&added, &removed).await
}
