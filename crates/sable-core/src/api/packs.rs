
use matrix_sdk::ruma::OwnedRoomId;
use serde::{Deserialize, Serialize};

use super::SessionHandler;
use crate::SignedIn;
use crate::protocol::{RpcError, ImagePackView, PacksStateView, SubscriptionId, PackAddressView, PackDraftView, PackImageDraftView};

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

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PackTargetView {
    Room {
        room_id: OwnedRoomId,
        state_key: String,
    },
    /// `im.ponies.user_emotes`, the account's own pack.
    Account,
}

/// Lists the packs of every room without a `room_id`. Closed with `timeline.unsubscribe`.
#[sable_macros::wire(params)]
pub struct SubscribeParams {
    #[serde(default)]
    pub room_id: Option<OwnedRoomId>,
}

/// Later changes arrive as `image_packs_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeOk {
    pub subscription: SubscriptionId,
    pub packs: Vec<ImagePackView>,
    pub state: PacksStateView,
}

impl SessionHandler for SubscribeParams {
    type Ok = SubscribeOk;

    async fn run(self, session: &SignedIn) -> Result<SubscribeOk, RpcError> {
        session.subscribe_packs(self.room_id).await
    }
}

#[sable_macros::wire(params)]
pub struct ListParams {
    pub room_id: OwnedRoomId,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct ListOk {
    pub packs: Vec<ImagePackView>,
    pub complete: bool,
}

impl SessionHandler for ListParams {
    type Ok = ListOk;

    async fn run(self, session: &SignedIn) -> Result<ListOk, RpcError> {
        session.image_packs(self.room_id, false).await
    }
}

#[sable_macros::wire(params)]
pub struct ListAllParams {}

impl SessionHandler for ListAllParams {
    type Ok = Vec<ImagePackView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<ImagePackView>, RpcError> {
        session.all_image_packs().await
    }
}

#[sable_macros::wire(params)]
pub struct SaveParams {
    pub target: PackTargetView,
    pub draft: PackDraftView,
}

impl SessionHandler for SaveParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.save_image_pack(self.target, &self.draft).await
    }
}

/// The state key is derived from the name and kept unique in the room.
#[sable_macros::wire(params)]
pub struct CreateRoomPackParams {
    pub room_id: OwnedRoomId,
    pub name: String,
}

impl SessionHandler for CreateRoomPackParams {
    type Ok = String;

    async fn run(self, session: &SignedIn) -> Result<String, RpcError> {
        session.create_room_image_pack(self.room_id, &self.name)
            .await
    }
}

/// Clears the legacy copy too, or the pack would come back from it.
#[sable_macros::wire(params)]
pub struct DeleteRoomPackParams {
    pub room_id: OwnedRoomId,
    pub state_key: String,
}

impl SessionHandler for DeleteRoomPackParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.delete_room_image_pack(self.room_id, &self.state_key)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct ConvertLegacyParams {
    pub room_id: OwnedRoomId,
    pub state_keys: Vec<String>,
}

impl SessionHandler for ConvertLegacyParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.convert_legacy_image_packs(&self.room_id, &self.state_keys)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct RemoveLegacyParams {
    pub room_id: OwnedRoomId,
    pub state_keys: Vec<String>,
}

impl SessionHandler for RemoveLegacyParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.remove_legacy_image_packs(&self.room_id, &self.state_keys)
            .await
    }
}

/// Merges into the account pack, renaming a shortcode that is taken.
#[sable_macros::wire(params)]
pub struct AddAccountImagesParams {
    pub images: Vec<PackImageDraftView>,
}

impl SessionHandler for AddAccountImagesParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.add_account_pack_images(&self.images).await
    }
}

#[sable_macros::wire(params)]
pub struct SubscriptionsParams {}

impl SessionHandler for SubscriptionsParams {
    type Ok = Vec<PackAddressView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<PackAddressView>, RpcError> {
        session.pack_subscriptions().await
    }
}

#[sable_macros::wire(params)]
pub struct SetSubscriptionsParams {
    pub added: Vec<PackAddressView>,
    pub removed: Vec<PackAddressView>,
}

impl SessionHandler for SetSubscriptionsParams {
    type Ok = Vec<PackAddressView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<PackAddressView>, RpcError> {
        session.set_pack_subscriptions(&self.added, &self.removed)
            .await
    }
}
