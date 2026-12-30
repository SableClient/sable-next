use std::future::{self, Future};
use std::sync::Arc;

use matrix_sdk::ruma::OwnedRoomId;

use super::{Handler, SessionHandler};
use crate::SignedIn;
use crate::Core;
use crate::personas::RoomAssociation;
use crate::protocol::{RpcError, PersonaCatalogView, PersonaView};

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

#[sable_macros::wire(params)]
pub struct ListParams {
    #[serde(default)]
    pub stored: bool,
}

impl SessionHandler for ListParams {
    type Ok = PersonaCatalogView;

    async fn run(self, session: &SignedIn) -> Result<PersonaCatalogView, RpcError> {
        if self.stored {
            session.stored_personas().await
        } else {
            session.personas().await
        }
    }
}

#[sable_macros::wire(params)]
pub struct SaveParams {
    pub persona: PersonaView,
    pub base_persona: PersonaView,
    #[serde(default)]
    pub previous_id: Option<String>,
}

impl SessionHandler for SaveParams {
    type Ok = Vec<PersonaView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<PersonaView>, RpcError> {
        session.save_persona(self).await
    }
}

#[sable_macros::wire(params)]
pub struct RemoveParams {
    pub id: String,
}

impl SessionHandler for RemoveParams {
    type Ok = Vec<PersonaView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<PersonaView>, RpcError> {
        session.remove_persona(&self.id).await
    }
}

#[sable_macros::wire(params)]
pub struct ReorderParams {
    pub ids: Vec<String>,
}

impl SessionHandler for ReorderParams {
    type Ok = Vec<PersonaView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<PersonaView>, RpcError> {
        session.reorder_personas(self).await
    }
}

#[sable_macros::wire(params)]
pub struct SetSelectionParams {
    #[serde(default)]
    pub room_id: Option<OwnedRoomId>,
    pub persona_id: Option<String>,
    #[serde(default)]
    pub alternate_avatar_id: Option<String>,
    #[serde(default)]
    pub valid_until: Option<u64>,
}

impl SessionHandler for SetSelectionParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_persona_selection(self)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct DisableRoomParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for DisableRoomParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_room_association(self.room_id.as_str(), RoomAssociation::Disabled)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct AccountRoomParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for AccountRoomParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_room_association(self.room_id.as_str(), RoomAssociation::Account)
            .await
    }
}

/// The persona catalog as a backup file's text.
#[sable_macros::wire(params)]
pub struct BackupParams {}

impl SessionHandler for BackupParams {
    type Ok = String;

    async fn run(self, session: &SignedIn) -> Result<String, RpcError> {
        session.persona_backup().await
    }
}

/// Refuses a file that is not a persona backup, without touching anything.
#[sable_macros::wire(params)]
pub struct CheckBackupParams {
    pub backup: String,
}

impl Handler for CheckBackupParams {
    type Ok = ();

    fn run(self, _core: &Arc<Core>) -> impl Future<Output = Result<(), RpcError>> {
        future::ready(Core::check_persona_backup(&self.backup))
    }
}

/// Replaces the persona catalog with the one in a backup file.
#[sable_macros::wire(params)]
pub struct RestoreBackupParams {
    pub backup: String,
}

impl SessionHandler for RestoreBackupParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.restore_persona_backup(&self.backup).await
    }
}
