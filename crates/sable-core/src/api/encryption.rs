use matrix_sdk::encryption::recovery::RecoveryError;
use matrix_sdk::ruma::events::SyncStateEvent;
use matrix_sdk::ruma::events::room::history_visibility::HistoryVisibility;
use matrix_sdk::ruma::events::room::member::MembershipState;
use matrix_sdk::ruma::{OwnedDeviceId, OwnedRoomId, OwnedUserId, UserId};
use matrix_sdk_base::crypto::olm::InboundGroupSession;
use matrix_sdk_base::deserialized_responses::MemberEvent;
use sable_macros::rpc;
use serde::Serialize;

use crate::key_backup::ReadableBackup;
use crate::protocol::{
    DehydratedDeviceView, DeviceView, EncryptionStatusView, IdentityResetStep,
    KeyBackupDownloadView, KeyBackupStatusView, RpcCode, RpcError, ShareHistoryView,
    SignOutSafetyView, UserSecurityView,
};
use crate::verification::{self, VERIFICATION_METHODS, encryption_status, sign_out_safety};
use crate::{ResultExt, SignedIn};

pub use crate::accounts::DeleteDeviceParams;
pub use crate::room_keys::ImportRoomKeysOk;
pub use crate::verification::ContinueIdentityResetParams;

domain! {
    status,
    key_backup_status,
    download_key_backup,
    sign_out_safety,
    devices,
    user_security,
    recover_identity,
    enable_recovery,
    reset_recovery_key,
    reset_identity,
    continue_identity_reset,
    cancel_identity_reset,
    export_room_keys,
    import_room_keys,
    delete_device,
    rename_device,
    discard_room_key,
    share_history,
    dehydrated_device,
    set_dehydrated_device,
    request_verification,
    withdraw_verification,
    set_device_blocked,
    accept_verification,
    scan_verification_qr,
    start_sas_verification,
    confirm_verification,
    cancel_verification,
}

#[rpc]
async fn status(session: &SignedIn) -> Result<EncryptionStatusView, RpcError> {
    let client = session.client();
    Ok(session
        .core()
        .with_open_stores(async || encryption_status(client).await)
        .await)
}

#[rpc]
async fn key_backup_status(session: &SignedIn) -> Result<KeyBackupStatusView, RpcError> {
    session.key_backup_status().await
}

#[rpc]
async fn download_key_backup(
    session: &SignedIn,
    request_id: String,
) -> Result<KeyBackupDownloadView, RpcError> {
    session.download_key_backup(request_id).await
}

#[rpc]
async fn sign_out_safety(session: &SignedIn) -> Result<SignOutSafetyView, RpcError> {
    Ok(sign_out_safety(session, session.client()).await)
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct DevicesOk {
    pub devices: Vec<DeviceView>,
}

#[rpc]
async fn devices(session: &SignedIn) -> Result<DevicesOk, RpcError> {
    let client = session.client();

    Ok(DevicesOk {
        devices: verification::own_devices(client).await,
    })
}

#[rpc]
async fn user_security(
    session: &SignedIn,
    user_id: OwnedUserId,
) -> Result<UserSecurityView, RpcError> {
    verification::user_security(session, &user_id).await
}

#[rpc]
async fn recover_identity(session: &SignedIn, recovery_key: String) -> Result<(), RpcError> {
    let client = session.client();
    client
        .encryption()
        .recovery()
        .recover_and_fix_backup(&recovery_key)
        .await
        .map_err(|error| session.core().recovery_error(&error))?;
    session.adopt_account_data_key(&recovery_key).await;
    Ok(())
}

/// First-time cross-signing and key backup. Without it a lone session can
/// never verify a second. The returned key is unrecoverable, so a UI must
/// make the user store it.
#[rpc]
async fn enable_recovery(
    session: &SignedIn,
    /// A passphrase to unlock the key with. The key is returned either way.
    #[serde(default)]
    passphrase: Option<String>,
    /// Deletes the unreadable server backup and the history it holds.
    #[serde(default)]
    replace_backup: bool,
    /// Turns the account's key backup back on. Without it, a backup the account paused ends
    /// the call with `backup_paused`.
    #[serde(default)]
    resume_backup: bool,
) -> Result<String, RpcError> {
    let client = session.client();
    let backups = client.encryption().backups();
    // A backup paused by the account preference is not enabled either, yet it is readable, so
    // it is turned back on, once the user agrees, instead of being offered for replacement.
    let resumed = !backups.are_enabled().await
        && match session.resume_readable_backup(resume_backup).await? {
            ReadableBackup::Paused => return Err(RpcCode::BackupPaused.into()),
            ReadableBackup::Resumed => true,
            ReadableBackup::None => false,
        };
    if replace_backup && !resumed && session.server_backup_unreadable().await? {
        backups
            .disable_and_delete()
            .await
            .or_failed(session.core(), "replace_backup")?;
    }
    let recovery = client.encryption().recovery();
    let enable = recovery.enable();

    let recovery_key = match &passphrase {
        Some(passphrase) => enable.with_passphrase(passphrase).await,
        None => enable.await,
    }
    .map_err(|error| match error {
        RecoveryError::BackupExistsOnServer => RpcCode::BackupExists.into(),
        error => session.core().failed_with("enable_recovery", &error),
    })?;
    session.adopt_account_data_key(&recovery_key).await;
    Ok(recovery_key)
}

#[rpc]
async fn reset_recovery_key(
    session: &SignedIn,
    #[serde(default)] passphrase: Option<String>,
) -> Result<String, RpcError> {
    let client = session.client();
    let recovery = client.encryption().recovery();
    let reset = recovery.reset_key();

    let recovery_key = match &passphrase {
        Some(passphrase) => reset.with_passphrase(passphrase).await,
        None => reset.await,
    }
    .or_failed(session.core(), "reset_recovery_key")?;
    session.adopt_account_data_key(&recovery_key).await;
    Ok(recovery_key)
}

/// Destructive from the first call: the key backup and secret storage are
/// gone before the server is asked for authentication.
#[rpc]
async fn reset_identity(session: &SignedIn) -> Result<IdentityResetStep, RpcError> {
    session.reset_identity().await
}

#[rpc]
async fn continue_identity_reset(
    session: &SignedIn,
    params: ContinueIdentityResetParams,
) -> Result<String, RpcError> {
    session.continue_identity_reset(params).await
}

#[rpc]
async fn cancel_identity_reset(session: &SignedIn) -> Result<(), RpcError> {
    session.cancel_identity_reset().await;
    Ok(())
}

#[rpc]
async fn export_room_keys(
    session: &SignedIn,
    passphrase: String,
    #[serde(default)] room_id: Option<OwnedRoomId>,
) -> Result<String, RpcError> {
    session
        .export_room_keys(&passphrase, room_id.as_deref())
        .await
}

#[rpc]
async fn import_room_keys(
    session: &SignedIn,
    export: String,
    passphrase: String,
) -> Result<ImportRoomKeysOk, RpcError> {
    session.import_room_keys(&export, &passphrase).await
}

// Returns the account page that deletes the device under OAuth.
#[rpc]
async fn delete_device(
    session: &SignedIn,
    params: DeleteDeviceParams,
) -> Result<Option<String>, RpcError> {
    session.delete_device(params).await
}

#[rpc]
async fn rename_device(
    session: &SignedIn,
    device_id: OwnedDeviceId,
    display_name: String,
) -> Result<(), RpcError> {
    let client = session.client();
    client
        .rename_device(&device_id, &display_name)
        .await
        .or_failed(session.core(), "rename_device")?;
    session.emit_devices(client).await;
    Ok(())
}

#[rpc]
async fn discard_room_key(session: &SignedIn, room_id: OwnedRoomId) -> Result<(), RpcError> {
    session
        .room(&room_id)?
        .discard_room_key()
        .await
        .or_failed(session.core(), "discard_room_key")?;
    Ok(())
}

/// MSC4268: the recipient only accepts the keys from whoever invited them.
#[rpc]
async fn share_history(
    session: &SignedIn,
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
) -> Result<ShareHistoryView, RpcError> {
    let room = session.room(&room_id)?;
    share_room_history(session, &room, &user_id, false).await
}

/// `inviting` skips the inviter check: the invite that makes us the inviter
/// is about to be sent.
pub(crate) async fn share_room_history(
    signed_in: &SignedIn,
    room: &matrix_sdk::Room,
    user_id: &UserId,
    inviting: bool,
) -> Result<ShareHistoryView, RpcError> {
    let core = signed_in.core();
    if !room.encryption_state().is_encrypted() {
        return Ok(ShareHistoryView::Unencrypted);
    }
    let client = signed_in.client();
    let own = client.user_id().ok_or(RpcCode::NotLoggedIn)?;
    let identity = client
        .encryption()
        .get_user_identity(own)
        .await
        .or_failed(core, "share_history")?;
    if identity.is_none() {
        return Ok(ShareHistoryView::NoCrossSigning);
    }
    if matches!(
        room.history_visibility_or_default(),
        HistoryVisibility::Joined | HistoryVisibility::Invited
    ) {
        return Ok(ShareHistoryView::HistoryNotShared);
    }
    if !inviting && bundle_refused(room, own, user_id).await {
        return Ok(ShareHistoryView::NotInvited);
    }
    // Bundles only go to devices the recipient has cross-signed.
    client
        .encryption()
        .request_user_identity(user_id)
        .await
        .or_failed(core, "share_history")?;
    let devices = client
        .encryption()
        .get_user_devices(user_id)
        .await
        .or_failed(core, "share_history")?;
    if !devices
        .devices()
        .any(|device| device.is_cross_signed_by_owner())
    {
        return Ok(ShareHistoryView::NoVerifiedDevices);
    }
    room.share_history_with(user_id)
        .await
        .or_failed(core, "share_history")?;
    let base = signed_in.base_client().await?;
    let machine = base.olm_machine().await;
    let machine = machine.as_ref().ok_or(RpcCode::NotLoggedIn)?;
    let sessions = machine
        .store()
        .get_inbound_group_sessions_by_room_id(room.room_id())
        .await
        .or_failed(core, "share_history")?;
    if !sessions.iter().any(InboundGroupSession::shared_history) {
        return Ok(ShareHistoryView::NothingToShare);
    }
    Ok(ShareHistoryView::Shared)
}

/// True when the room state shows `user_id` will drop a bundle from `own`.
async fn bundle_refused(room: &matrix_sdk::Room, own: &UserId, user_id: &UserId) -> bool {
    let member = match room.get_member_no_sync(user_id).await {
        Ok(Some(member)) => Some(member),
        _ => room.get_member(user_id).await.ok().flatten(),
    };
    let Some(member) = member else {
        return false;
    };
    let event = member.event();
    match event.membership() {
        MembershipState::Invite => event.sender() != own,
        MembershipState::Leave | MembershipState::Ban => true,
        MembershipState::Join => {
            let MemberEvent::Sync(SyncStateEvent::Original(join)) = &**event else {
                return false;
            };
            match join
                .unsigned
                .prev_content
                .as_ref()
                .map(|previous| &previous.membership)
            {
                Some(MembershipState::Leave) => true,
                Some(MembershipState::Invite) => {
                    let Some(invite) = join.unsigned.replaces_state.as_ref() else {
                        return false;
                    };
                    let Ok(invite) = room.load_or_fetch_event(invite, None).await else {
                        return false;
                    };
                    invite
                        .raw()
                        .get_field::<OwnedUserId>("sender")
                        .ok()
                        .flatten()
                        .is_some_and(|sender| sender != own)
                }
                _ => false,
            }
        }
        _ => false,
    }
}

#[rpc]
async fn dehydrated_device(session: &SignedIn) -> Result<DehydratedDeviceView, RpcError> {
    session.dehydrated_device().await
}

#[rpc]
async fn set_dehydrated_device(
    session: &SignedIn,
    enabled: bool,
) -> Result<DehydratedDeviceView, RpcError> {
    session.set_dehydrated_device(enabled).await
}

/// Our own user id self-verifies another session. Progress arrives as
/// `CoreEvent::Verification`.
// Returns the flow id, carried by every later call and event for this verification.
#[rpc]
async fn request_verification(
    session: &SignedIn,
    user_id: OwnedUserId,
    #[serde(default)] device_id: Option<OwnedDeviceId>,
) -> Result<String, RpcError> {
    let encryption = session.client().encryption();
    let request = match device_id {
        Some(device_id) => encryption
            .get_device(&user_id, &device_id)
            .await
            .or_failed(session.core(), "request_verification_device")?
            .ok_or(RpcCode::Unavailable)?
            .request_verification_with_methods(VERIFICATION_METHODS.to_vec())
            .await
            .or_failed(session.core(), "request_verification")?,
        None => encryption
            .get_user_identity(&user_id)
            .await
            .or_failed(session.core(), "request_verification_identity")?
            .ok_or(RpcCode::Unavailable)?
            .request_verification_with_methods(VERIFICATION_METHODS.to_vec())
            .await
            .or_failed(session.core(), "request_verification")?,
    };

    if request.is_cancelled() {
        return Err(session.core().failed(
            "request_verification",
            "cancelled on creation by another ongoing request",
        ));
    }

    let flow_id = request.flow_id().to_owned();
    session.watch_verification(request);
    Ok(flow_id)
}

#[rpc]
async fn withdraw_verification(session: &SignedIn, user_id: OwnedUserId) -> Result<(), RpcError> {
    session
        .client()
        .encryption()
        .get_user_identity(&user_id)
        .await
        .or_failed(session.core(), "withdraw_verification_identity")?
        .ok_or(RpcCode::Unavailable)?
        .withdraw_verification()
        .await
        .or_failed(session.core(), "withdraw_verification")?;
    Ok(())
}

#[rpc]
async fn set_device_blocked(
    session: &SignedIn,
    user_id: OwnedUserId,
    device_id: OwnedDeviceId,
    blocked: bool,
) -> Result<(), RpcError> {
    verification::set_device_blocked(session, &user_id, &device_id, blocked).await
}

/// Also transitions into SAS, so the emoji need no further round trip.
#[rpc]
async fn accept_verification(
    session: &SignedIn,
    user_id: OwnedUserId,
    flow_id: String,
) -> Result<(), RpcError> {
    session
        .verification_request(&user_id, &flow_id)
        .await?
        .accept_with_methods(VERIFICATION_METHODS.to_vec())
        .await
        .or_failed(session.core(), "accept_verification")?;
    Ok(())
}

/// The bytes read from the other device's code, base64 encoded.
#[rpc]
async fn scan_verification_qr(
    session: &SignedIn,
    user_id: OwnedUserId,
    flow_id: String,
    data: String,
) -> Result<(), RpcError> {
    session.scan_verification_qr(user_id, flow_id, &data).await
}

/// Leaves the codes for emoji.
#[rpc]
async fn start_sas_verification(
    session: &SignedIn,
    user_id: OwnedUserId,
    flow_id: String,
) -> Result<(), RpcError> {
    session
        .verification_request(&user_id, &flow_id)
        .await?
        .start_sas()
        .await
        .or_failed(session.core(), "start_sas_verification")?
        .ok_or(RpcCode::Unavailable)?;
    Ok(())
}

/// The emoji matched, or the other device showed that it scanned our code.
#[rpc]
async fn confirm_verification(
    session: &SignedIn,
    user_id: OwnedUserId,
    flow_id: String,
) -> Result<(), RpcError> {
    match session.sas(&user_id, &flow_id).await {
        Ok(sas) => sas.confirm().await,
        Err(_) => session.qr(&user_id, &flow_id).await?.confirm().await,
    }
    .or_failed(session.core(), "confirm_verification")?;
    Ok(())
}

#[rpc]
async fn cancel_verification(
    session: &SignedIn,
    user_id: OwnedUserId,
    flow_id: String,
    /// The emoji differed. An attack signal the other side must be told
    /// about. A plain cancel is not.
    mismatch: bool,
) -> Result<(), RpcError> {
    let (user_id, flow_id) = (&user_id, &flow_id);
    // No SAS to report a mismatch on before the emoji show.
    match session.sas(user_id, flow_id).await {
        Ok(sas) if mismatch => sas
            .mismatch()
            .await
            .or_failed(session.core(), "cancel_verification_mismatch")?,
        Ok(sas) => sas
            .cancel()
            .await
            .or_failed(session.core(), "cancel_verification_sas")?,
        Err(_) if let Ok(qr) = session.qr(user_id, flow_id).await => {
            qr.cancel()
                .await
                .or_failed(session.core(), "cancel_verification_qr")?;
        }
        Err(_) => session
            .verification_request(user_id, flow_id)
            .await?
            .cancel()
            .await
            .or_failed(session.core(), "cancel_verification")?,
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::events::AnySyncStateEvent;
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{event_id, room_id, user_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::{JoinedRoomBuilder, event_factory::EventFactory};
    use serde_json::{Value, json};

    use super::*;
    use crate::test_support::raw;

    fn room() -> JoinedRoomBuilder {
        JoinedRoomBuilder::new(room_id!("!history:localhost"))
    }

    fn join(previous: Option<&str>, replaces_state: Option<&str>) -> Raw<AnySyncStateEvent> {
        let mut unsigned = json!({});
        if let Some(membership) = previous {
            unsigned["prev_content"] = json!({ "membership": membership });
        }
        if let Some(event_id) = replaces_state {
            unsigned["replaces_state"] = Value::from(event_id);
        }
        raw(&json!({
            "type": "m.room.member",
            "state_key": "@bob:localhost",
            "sender": "@bob:localhost",
            "event_id": "$join",
            "origin_server_ts": 1,
            "content": { "membership": "join" },
            "unsigned": unsigned,
        }))
    }

    /// `None` means we sent the invite.
    async fn refused(
        inviter: Option<&UserId>,
        state: impl FnOnce(&EventFactory, &UserId) -> JoinedRoomBuilder,
    ) -> bool {
        let server = MatrixMockServer::new().await;
        let client = server.client_builder().build().await;
        let own = client.user_id().unwrap().to_owned();
        let factory = EventFactory::new().room(room_id!("!history:localhost"));
        let room = server.sync_room(&client, state(&factory, &own)).await;
        server
            .mock_room_event()
            .match_event_id()
            .ok(factory
                .member(inviter.unwrap_or(&own))
                .invited(user_id!("@bob:localhost"))
                .event_id(event_id!("$invite"))
                .into_event())
            .mount()
            .await;
        bundle_refused(&room, &own, user_id!("@bob:localhost")).await
    }

    #[tokio::test]
    async fn an_invite_we_sent_takes_the_bundle() {
        assert!(
            !refused(None, |factory, own| room().add_state_event(
                factory.member(own).invited(user_id!("@bob:localhost"))
            ))
            .await
        );
    }

    #[tokio::test]
    async fn an_invite_someone_else_sent_drops_it() {
        let carol = user_id!("@carol:localhost");
        assert!(
            refused(None, |factory, _| room().add_state_event(
                factory.member(carol).invited(user_id!("@bob:localhost"))
            ))
            .await
        );
    }

    #[tokio::test]
    async fn a_join_that_accepted_our_invite_takes_it() {
        assert!(
            !refused(None, |_, _| room()
                .add_state_bulk([join(Some("invite"), Some("$invite"))]))
            .await
        );
    }

    #[tokio::test]
    async fn a_join_that_accepted_someone_elses_invite_drops_it() {
        let carol = user_id!("@carol:localhost");
        assert!(
            refused(Some(carol), |_, _| room()
                .add_state_bulk([join(Some("invite"), Some("$invite"))]))
            .await
        );
    }

    #[tokio::test]
    async fn a_join_without_an_invite_drops_it() {
        assert!(
            refused(None, |_, _| room()
                .add_state_bulk([join(Some("leave"), None)]))
            .await
        );
    }

    #[tokio::test]
    async fn a_join_with_no_history_is_left_to_their_client() {
        assert!(!refused(None, |_, _| room().add_state_bulk([join(None, None)])).await);
    }

    #[tokio::test]
    async fn someone_we_know_nothing_about_is_left_to_their_client() {
        assert!(!refused(None, |_, _| room()).await);
    }

    #[tokio::test]
    async fn a_profile_change_after_joining_is_left_to_their_client() {
        assert!(
            !refused(None, |_, _| room()
                .add_state_bulk([join(Some("join"), Some("$invite"))]))
            .await
        );
    }

    #[tokio::test]
    async fn someone_who_left_drops_it() {
        assert!(
            refused(None, |factory, _| room().add_state_event(
                factory.member(user_id!("@bob:localhost")).leave()
            ))
            .await
        );
    }
}
