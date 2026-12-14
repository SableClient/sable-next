use crate::api::encryption::ContinueIdentityResetParams;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use std::time::Duration;

use crate::tasks::JoinHandleExt;
use base64::Engine;
use futures_util::StreamExt;
use matrix_sdk::EncryptionState;
use matrix_sdk::encryption::recovery::{IdentityResetHandle, RecoveryError};
use matrix_sdk::encryption::verification::{
    QrVerification, QrVerificationData, QrVerificationState, SasState, SasVerification,
    VerificationRequest, VerificationRequestState,
};
use matrix_sdk::encryption::{CrossSigningResetAuthType, recovery::RecoveryState};
use matrix_sdk::executor::spawn;
use matrix_sdk::ruma::api::client::uiaa::{AuthData, AuthType, Password, UserIdentifier};
use matrix_sdk::ruma::events::GlobalAccountDataEventType;
use matrix_sdk::ruma::events::key::verification::VerificationMethod;
use matrix_sdk::ruma::events::key::verification::cancel::CancelCode;
use matrix_sdk::ruma::events::key::verification::request::ToDeviceKeyVerificationRequestEvent;
use matrix_sdk::ruma::events::room::message::{MessageType, OriginalSyncRoomMessageEvent};
use matrix_sdk::ruma::events::secret_storage::default_key::SecretStorageDefaultKeyEventContent;
use matrix_sdk::ruma::{DeviceId, OwnedUserId, UserId};
use matrix_sdk_base::crypto::LocalTrust;
use qrcode::bits::Bits;
use qrcode::{Color, EcLevel, QrCode, Version};

use crate::ResultExt;
use crate::SignedIn;
use crate::protocol::{
    CoreEvent, DeviceView, EmojiView, EncryptionStatusView, IdentityResetStep, QrCodeView,
    RecoveryStateView, RpcCode, RpcError, SignOutSafetyView, SigningKeysView, UserDeviceView,
    UserSecurityView, VerificationStateView, VerificationView,
};

use crate::Core;

const BACKUP_SETTLE_TIMEOUT: Duration = Duration::from_secs(5);

pub(crate) const VERIFICATION_METHODS: [VerificationMethod; 4] = [
    VerificationMethod::SasV1,
    VerificationMethod::QrCodeShowV1,
    VerificationMethod::QrCodeScanV1,
    VerificationMethod::ReciprocateV1,
];

pub(crate) struct PendingIdentityReset {
    generation: u64,
    handle: Arc<IdentityResetHandle>,
}

impl SignedIn {
    pub(crate) async fn reset_identity(&self) -> Result<IdentityResetStep, RpcError> {
        let client = self.client();
        let generation = self.generation();
        self.cancel_identity_reset().await;

        let Some(handle) = client
            .encryption()
            .recovery()
            .reset_identity()
            .await
            .or_failed(self.core(), "reset_identity")?
        else {
            return Ok(IdentityResetStep::Done {
                recovery_key: self.enable_reset_recovery().await?,
            });
        };

        let step = match handle.auth_type() {
            CrossSigningResetAuthType::OAuth(info) => IdentityResetStep::Approve {
                url: info.approval_url.to_string(),
            },
            CrossSigningResetAuthType::Uiaa(_) => IdentityResetStep::Password,
        };

        #[cfg_attr(
            target_family = "wasm",
            expect(
                clippy::arc_with_non_send_sync,
                reason = "the WASM core is single-threaded"
            )
        )]
        let handle = Arc::new(handle);
        *self.state().pending_identity_reset.lock() =
            Some(PendingIdentityReset { generation, handle });
        Ok(step)
    }

    pub(crate) async fn continue_identity_reset(
        &self,
        ContinueIdentityResetParams { password }: ContinueIdentityResetParams,
    ) -> Result<String, RpcError> {
        let client = self.client();
        let generation = self.generation();
        let handle = match &*self.state().pending_identity_reset.lock() {
            Some(pending) if pending.generation == generation => pending.handle.clone(),
            _ => return Err(RpcCode::Unavailable.into()),
        };

        let auth = match (handle.auth_type(), password) {
            (CrossSigningResetAuthType::OAuth(info), _) => info.as_auth_data(),
            (CrossSigningResetAuthType::Uiaa(uiaa), Some(password)) => {
                let user_id = client.user_id().ok_or(RpcCode::NotLoggedIn)?.to_owned();
                let mut auth = Password::new(UserIdentifier::Matrix(user_id.into()), password);
                auth.session = Some(uiaa.session().to_owned());
                AuthData::Password(auth)
            }
            (CrossSigningResetAuthType::Uiaa(_), None) => {
                return Err(RpcCode::InteractiveAuthRequired {
                    stages: vec![AuthType::Password.as_str().to_owned()],
                }
                .into());
            }
        };

        handle.reset(auth).await.map_err(|error| match &error {
            RecoveryError::Sdk(sdk) if sdk.as_uiaa_response().is_some() => {
                crate::errors::coded("reset_identity_auth", RpcCode::Denied, &error)
            }
            _ => self.core().failed_with("reset_identity_auth", &error),
        })?;

        {
            let mut pending = self.state().pending_identity_reset.lock();
            if !pending
                .as_ref()
                .is_some_and(|pending| Arc::ptr_eq(&pending.handle, &handle))
            {
                return Err(RpcCode::Unavailable.into());
            }
            pending.take();
        }

        self.enable_reset_recovery().await
    }

    async fn enable_reset_recovery(&self) -> Result<String, RpcError> {
        let client = self.client();
        let recovery_key = client
            .encryption()
            .recovery()
            .enable()
            .await
            .or_failed(self.core(), "reset_identity_enable_recovery")?;
        self.adopt_account_data_key(&recovery_key).await;
        Ok(recovery_key)
    }

    /// Self-verification travels to-device, verifying someone else as a DM
    /// message, so both need a handler or one direction never prompts.
    pub(crate) fn watch_incoming_verifications(&self) {
        let client = self.client();
        let handle = client.add_event_handler({
            let core = self.clone();
            move |event: ToDeviceKeyVerificationRequestEvent, client: matrix_sdk::Client| {
                let core = core.clone();

                async move {
                    let request = client
                        .encryption()
                        .get_verification_request(
                            &event.sender,
                            event.content.transaction_id.as_str(),
                        )
                        .await;

                    tracing::info!(
                        operation = "verification",
                        request_available = request.is_some(),
                        "received to-device verification request"
                    );

                    if let Some(request) = request {
                        core.receive_verification_request(request);
                    }
                }
            }
        });
        self.track_session_handler(client, handle);

        let handle = client.add_event_handler({
            let core = self.clone();
            move |event: OriginalSyncRoomMessageEvent, client: matrix_sdk::Client| {
                let core = core.clone();

                async move {
                    if !matches!(event.content.msgtype, MessageType::VerificationRequest(_)) {
                        return;
                    }

                    if let Some(request) = client
                        .encryption()
                        .get_verification_request(&event.sender, event.event_id.as_str())
                        .await
                    {
                        core.watch_verification(request);
                    }
                }
            }
        });
        self.track_session_handler(client, handle);
    }

    fn receive_verification_request(&self, request: VerificationRequest) {
        self.watch_verification(request);
    }

    /// The request and the SAS it becomes are two objects with two state enums.
    /// Both funnel into one event stream keyed by the flow id.
    pub(crate) fn watch_verification(&self, request: VerificationRequest) {
        let core = self.clone();
        let task = spawn(async move {
            let user_id = request.other_user_id().to_owned();
            let flow_id = request.flow_id().to_owned();

            let changes = request.changes();
            let mut changes = futures_util::stream::iter([request.state()]).chain(changes);
            let current_sas = Arc::new(AtomicUsize::new(0));

            while let Some(state) = changes.next().await {
                match state {
                    VerificationRequestState::Ready {
                        their_methods,
                        our_methods,
                        ..
                    } => {
                        let can_scan = their_methods.contains(&VerificationMethod::QrCodeShowV1)
                            && our_methods.contains(&VerificationMethod::QrCodeScanV1);
                        let can_compare = their_methods.contains(&VerificationMethod::SasV1)
                            && our_methods.contains(&VerificationMethod::SasV1);
                        let qr = match request.generate_qr_code().await {
                            Ok(qr) => qr,
                            Err(error) => {
                                core.core()
                                    .failed_with("verification_generate_qr_code", &error);
                                None
                            }
                        };

                        if qr.is_none() && !can_scan {
                            if request.we_started()
                                && let Err(error) = request.start_sas().await
                            {
                                core.core().failed_with("verification_start_sas", &error);
                            }

                            core.core().emit_verification(
                                &user_id,
                                &flow_id,
                                VerificationView::Waiting,
                            );
                            continue;
                        }

                        let shown = qr.as_ref().and_then(qr_code_view);
                        if let Some(qr) = qr {
                            core.watch_qr(user_id.clone(), flow_id.clone(), qr);
                        }
                        core.core().emit_verification(
                            &user_id,
                            &flow_id,
                            VerificationView::Choose {
                                qr: shown,
                                can_scan,
                                can_compare,
                            },
                        );
                    }

                    VerificationRequestState::Transitioned { verification, .. } => {
                        if let Some(sas) = verification.sas() {
                            let generation = current_sas.fetch_add(1, Ordering::SeqCst) + 1;
                            core.watch_sas(
                                user_id.clone(),
                                flow_id.clone(),
                                sas,
                                current_sas.clone(),
                                generation,
                            );
                        }
                    }

                    other => {
                        let view = request_view(&request, &other);
                        let done = matches!(
                            view,
                            VerificationView::Done
                                | VerificationView::Cancelled { .. }
                                | VerificationView::AcceptedElsewhere
                        );
                        if current_sas.load(Ordering::SeqCst) == 0 {
                            core.core().emit_verification(&user_id, &flow_id, view);
                        }

                        if done {
                            break;
                        }
                    }
                }
            }
        })
        .abort_on_drop();
        self.track_session_task(task);
    }

    fn watch_sas(
        &self,
        user_id: OwnedUserId,
        flow_id: String,
        sas: SasVerification,
        current_sas: Arc<AtomicUsize>,
        generation: usize,
    ) {
        let core = self.clone();
        let task = spawn(async move {
            let mut changes = sas.changes();
            core.core()
                .emit_verification(&user_id, &flow_id, sas_view(&sas, &sas.state()));

            if let Err(error) = sas.accept().await {
                core.core().failed_with("verification_accept_sas", &error);
                if let Err(error) = sas.cancel().await {
                    core.core().failed_with("verification_cancel_sas", &error);
                }
                core.core().emit_verification(
                    &user_id,
                    &flow_id,
                    VerificationView::Cancelled {
                        reason: "The emoji comparison could not be started".to_owned(),
                    },
                );
                return;
            }

            while let Some(state) = changes.next().await {
                if current_sas.load(Ordering::SeqCst) != generation {
                    break;
                }
                let view = sas_view(&sas, &state);
                let done = matches!(
                    view,
                    VerificationView::Done | VerificationView::Cancelled { .. }
                );
                let view = if sas.is_done()
                    && !core
                        .verified_after_done(&user_id, sas.other_device().device_id())
                        .await
                {
                    core.unsigned_after_done().await
                } else {
                    view
                };
                core.core().emit_verification(&user_id, &flow_id, view);

                if done {
                    break;
                }
            }
        })
        .abort_on_drop();
        self.track_session_task(task);
    }

    pub(crate) fn watch_qr(&self, user_id: OwnedUserId, flow_id: String, qr: QrVerification) {
        let core = self.clone();
        let task = spawn(async move {
            let changes = qr.changes();
            let mut changes = futures_util::stream::iter([qr.state()]).chain(changes);

            while let Some(state) = changes.next().await {
                let view = match state {
                    QrVerificationState::Started => continue,
                    QrVerificationState::Scanned => VerificationView::Scanned,
                    QrVerificationState::Reciprocated => VerificationView::Reciprocated,
                    QrVerificationState::Confirmed => VerificationView::Confirmed,
                    QrVerificationState::Done { .. } => VerificationView::Done,
                    QrVerificationState::Cancelled(info) => VerificationView::Cancelled {
                        reason: info.reason().to_owned(),
                    },
                };
                let done = matches!(
                    view,
                    VerificationView::Done | VerificationView::Cancelled { .. }
                );
                let view = if qr.is_done()
                    && !core
                        .verified_after_done(&user_id, qr.other_device().device_id())
                        .await
                {
                    core.unsigned_after_done().await
                } else {
                    view
                };
                core.core().emit_verification(&user_id, &flow_id, view);

                if done {
                    break;
                }
            }
        })
        .abort_on_drop();
        self.track_session_task(task);
    }

    /// A signed device that finished a verification without the other one
    /// getting signed is the side that could not sign.
    async fn unsigned_after_done(&self) -> VerificationView {
        let signed = self
            .client()
            .encryption()
            .get_own_device()
            .await
            .is_ok_and(|device| device.is_some_and(|device| device.is_cross_signed_by_owner()));
        if signed {
            could_not_sign()
        } else {
            not_cross_signed()
        }
    }

    pub(crate) async fn verified_after_done(&self, user_id: &UserId, device_id: &DeviceId) -> bool {
        let client = self.client();
        if client.user_id() != Some(user_id) {
            return true;
        }
        // Done can arrive before the other device uploads our cross-signature.
        for delay_ms in [0, 250, 500, 1000, 2000, 4000, 4000, 8000] {
            if delay_ms > 0 {
                matrix_sdk::sleep::sleep(Duration::from_millis(delay_ms)).await;
            }
            if let Err(error) = client.encryption().request_user_identity(user_id).await {
                self.core()
                    .failed_with("verification_refresh_identity", &error);
            }
            let encryption = client.encryption();
            let (own, other) = (
                encryption.get_own_device().await,
                encryption.get_device(user_id, device_id).await,
            );
            if [own, other].into_iter().all(|device| {
                device.is_ok_and(|device| {
                    device.is_some_and(|device| device.is_cross_signed_by_owner())
                })
            }) {
                return true;
            }
        }
        false
    }

    pub(crate) async fn verification_request(
        &self,
        user_id: &UserId,
        flow_id: &str,
    ) -> Result<VerificationRequest, RpcError> {
        self.client()
            .encryption()
            .get_verification_request(user_id, flow_id)
            .await
            .ok_or_else(|| RpcCode::UnknownVerification.into())
    }

    pub(crate) async fn scan_verification_qr(
        &self,
        user_id: OwnedUserId,
        flow_id: String,
        data: &str,
    ) -> Result<(), RpcError> {
        let data = base64::engine::general_purpose::STANDARD
            .decode(data)
            .ok()
            .and_then(|bytes| QrVerificationData::from_bytes(bytes).ok())
            .ok_or(RpcCode::InvalidVerificationCode)?;
        let qr = self
            .verification_request(&user_id, &flow_id)
            .await?
            .scan_qr_code(data)
            .await
            .or_failed(self.core(), "scan_verification_qr")?
            .ok_or(RpcCode::Unavailable)?;
        self.watch_qr(user_id, flow_id, qr);
        Ok(())
    }

    pub(crate) async fn qr(
        &self,
        user_id: &UserId,
        flow_id: &str,
    ) -> Result<QrVerification, RpcError> {
        self.client()
            .encryption()
            .get_verification(user_id, flow_id)
            .await
            .and_then(matrix_sdk::encryption::verification::Verification::qr)
            .ok_or_else(|| RpcCode::UnknownVerification.into())
    }

    pub(crate) async fn sas(
        &self,
        user_id: &UserId,
        flow_id: &str,
    ) -> Result<SasVerification, RpcError> {
        self.client()
            .encryption()
            .get_verification(user_id, flow_id)
            .await
            .and_then(matrix_sdk::encryption::verification::Verification::sas)
            .ok_or_else(|| RpcCode::UnknownVerification.into())
    }

    pub(crate) async fn cancel_identity_reset(&self) {
        let pending = self.state().pending_identity_reset.lock().take();
        if let Some(pending) = pending {
            pending.handle.cancel().await;
        }
    }
}

fn request_view(
    request: &VerificationRequest,
    state: &VerificationRequestState,
) -> VerificationView {
    match state {
        VerificationRequestState::Created { .. } => VerificationView::Requested {
            is_self: request.is_self_verification(),
            initiated_by_us: true,
        },
        VerificationRequestState::Requested { .. } => VerificationView::Requested {
            is_self: request.is_self_verification(),
            initiated_by_us: false,
        },
        VerificationRequestState::Done => VerificationView::Done,
        VerificationRequestState::Cancelled(info)
            if *info.cancel_code() == CancelCode::Accepted =>
        {
            VerificationView::AcceptedElsewhere
        }
        VerificationRequestState::Cancelled(info) => VerificationView::Cancelled {
            reason: info.reason().to_owned(),
        },
        _ => VerificationView::Waiting,
    }
}

fn sas_view(sas: &SasVerification, state: &SasState) -> VerificationView {
    match state {
        // From the SAS itself, so a flow joined mid-way still reports emoji.
        SasState::KeysExchanged { decimals, .. } => VerificationView::Compare {
            emojis: sas
                .emoji()
                .map(|emoji| {
                    emoji
                        .iter()
                        .map(|emoji| EmojiView {
                            symbol: emoji.symbol.to_owned(),
                            description: emoji.description.to_owned(),
                        })
                        .collect()
                })
                .unwrap_or_default(),
            decimals: *decimals,
        },
        SasState::Confirmed => VerificationView::Confirmed,
        SasState::Done { .. } => VerificationView::Done,
        SasState::Cancelled(info) => VerificationView::Cancelled {
            reason: info.reason().to_owned(),
        },
        _ => VerificationView::Waiting,
    }
}

fn qr_code_view(qr: &QrVerification) -> Option<QrCodeView> {
    level_h_code(&qr.to_bytes().ok()?)
}

pub(crate) fn level_h_code(data: &[u8]) -> Option<QrCodeView> {
    let code = (7..=40).find_map(|version| {
        let mut bits = Bits::new(Version::Normal(version));
        bits.push_byte_data(data).ok()?;
        bits.push_terminator(EcLevel::H).ok()?;
        QrCode::with_bits(bits, EcLevel::H).ok()
    })?;
    Some(QrCodeView {
        width: u32::try_from(code.width()).ok()?,
        modules: code
            .to_colors()
            .into_iter()
            .map(|color| if color == Color::Dark { '1' } else { '0' })
            .collect(),
    })
}

const fn verification_phase(state: &VerificationView) -> &'static str {
    match state {
        VerificationView::Requested { .. } => "requested",
        VerificationView::Waiting => "waiting",
        VerificationView::Choose { .. } => "choose",
        VerificationView::Scanned => "scanned",
        VerificationView::Reciprocated => "reciprocated",
        VerificationView::Compare { .. } => "compare",
        VerificationView::Confirmed => "confirmed",
        VerificationView::Done => "done",
        VerificationView::Cancelled { .. } => "cancelled",
        VerificationView::AcceptedElsewhere => "accepted_elsewhere",
    }
}

pub(crate) async fn own_devices(client: &matrix_sdk::Client) -> Vec<DeviceView> {
    let Some(user_id) = client.user_id() else {
        return Vec::new();
    };
    let own_device_id = client.device_id();
    let encryption = client.encryption().get_user_devices(user_id).await.ok();
    let mut views: Vec<DeviceView> = match client.devices().await {
        Ok(response) => response
            .devices
            .into_iter()
            .map(|device| {
                let crypto = encryption
                    .as_ref()
                    .and_then(|devices| devices.get(&device.device_id));
                let is_own = Some(device.device_id.as_ref()) == own_device_id;
                DeviceView {
                    is_own,
                    is_verified: crypto
                        .as_ref()
                        .is_some_and(|device| device_verified(device, is_own)),
                    cross_signed: crypto.as_ref().is_some_and(
                        matrix_sdk::encryption::identities::Device::is_cross_signed_by_owner,
                    ),
                    has_keys: crypto.is_some(),
                    display_name: device.display_name,
                    device_id: device.device_id,
                    last_seen_ts: device.last_seen_ts.map(|ts| u64::from(ts.get())),
                    last_seen_ip: device.last_seen_ip,
                }
            })
            .collect(),
        Err(error) => {
            tracing::warn!(%error, "could not refresh devices; using the crypto store");
            encryption
                .map(|devices| local_device_views(&devices, own_device_id))
                .unwrap_or_default()
        }
    };
    sort_devices(&mut views);
    views
}

pub(crate) async fn local_own_devices(client: &matrix_sdk::Client) -> Vec<DeviceView> {
    let Some(user_id) = client.user_id() else {
        return Vec::new();
    };
    let Ok(devices) = client.encryption().get_user_devices(user_id).await else {
        return Vec::new();
    };
    let mut views = local_device_views(&devices, client.device_id());
    sort_devices(&mut views);
    views
}

fn local_device_views(
    devices: &matrix_sdk::encryption::identities::UserDevices,
    own_device_id: Option<&DeviceId>,
) -> Vec<DeviceView> {
    devices
        .devices()
        .map(|device| DeviceView {
            is_own: Some(device.device_id()) == own_device_id,
            is_verified: device_verified(&device, Some(device.device_id()) == own_device_id),
            cross_signed: device.is_cross_signed_by_owner(),
            has_keys: true,
            display_name: device.display_name().map(str::to_owned),
            device_id: device.device_id().to_owned(),
            last_seen_ts: None,
            last_seen_ip: None,
        })
        .collect()
}

fn device_verified(device: &matrix_sdk::encryption::identities::Device, is_own: bool) -> bool {
    // Local key ownership alone does not cross-sign the current device.
    if is_own {
        device.is_cross_signed_by_owner()
    } else {
        device.is_verified()
    }
}

fn sort_devices(views: &mut [DeviceView]) {
    views.sort_by(|a, b| {
        b.is_own
            .cmp(&a.is_own)
            .then(b.last_seen_ts.cmp(&a.last_seen_ts))
            .then(a.device_id.cmp(&b.device_id))
    });
}

pub(crate) async fn user_security(
    signed_in: &SignedIn,
    user_id: &UserId,
) -> Result<UserSecurityView, RpcError> {
    let core = signed_in.core();
    let client = signed_in.client();
    let encryption = client.encryption();
    let identity = match encryption
        .get_user_identity(user_id)
        .await
        .or_failed(core, "user_security_identity")?
    {
        Some(identity) => Some(identity),
        None => encryption
            .request_user_identity(user_id)
            .await
            .or_failed(core, "user_security_request_identity")?,
    };
    let devices = encryption
        .get_user_devices(user_id)
        .await
        .or_failed(core, "user_security_devices")?;
    let verification_violation = identity
        .as_ref()
        .is_some_and(matrix_sdk::encryption::identities::UserIdentity::has_verification_violation);

    let mut devices: Vec<UserDeviceView> = devices
        .devices()
        .map(|device| {
            let cross_signed = device.is_cross_signed_by_owner();
            UserDeviceView {
                device_id: device.device_id().to_owned(),
                display_name: device.display_name().map(str::to_owned),
                verified: device.is_verified(),
                cross_signed,
                blocked: device.is_blacklisted(),
            }
        })
        .collect();
    devices.sort_by(|left, right| left.device_id.cmp(&right.device_id));

    Ok(UserSecurityView {
        verification: match identity.as_ref() {
            Some(identity) if identity.is_verified() => VerificationStateView::Verified,
            Some(_) => VerificationStateView::Unverified,
            None => VerificationStateView::Unknown,
        },
        verification_violation,
        devices,
    })
}

pub(crate) async fn set_device_blocked(
    core: &SignedIn,
    user_id: &UserId,
    device_id: &DeviceId,
    blocked: bool,
) -> Result<(), RpcError> {
    let device = core
        .client()
        .encryption()
        .get_device(user_id, device_id)
        .await
        .or_failed(core.core(), "set_device_blocked_device")?
        .ok_or(RpcCode::Unavailable)?;
    if device.is_blacklisted() == blocked {
        return Ok(());
    }
    device
        .set_local_trust(if blocked {
            LocalTrust::BlackListed
        } else {
            LocalTrust::Unset
        })
        .await
        .or_failed(core.core(), "set_device_blocked")
}

fn not_cross_signed() -> VerificationView {
    VerificationView::Cancelled {
        reason: "The other device did not sign this session, use your recovery key instead"
            .to_owned(),
    }
}

fn could_not_sign() -> VerificationView {
    VerificationView::Cancelled {
        reason:
            "This device could not sign the other one, enter your recovery key on this device first"
                .to_owned(),
    }
}

pub(crate) async fn encryption_status(client: &matrix_sdk::Client) -> EncryptionStatusView {
    let encryption = client.encryption();
    let cross_signing = encryption.cross_signing_status().await;
    let cross_signing_ready = cross_signing
        .as_ref()
        .is_some_and(matrix_sdk::encryption::CrossSigningStatus::is_complete);
    let signing_keys = cross_signing
        .map(|status| SigningKeysView {
            master: status.has_master,
            self_signing: status.has_self_signing,
            user_signing: status.has_user_signing,
        })
        .unwrap_or_default();
    let backup_unlocked = encryption.backups().are_enabled().await;
    let recovery_passphrase = recovery_passphrase(client).await;
    let account_data_key = crate::sealed_account_data::cached_key(client)
        .await
        .is_some();
    // The SDK's cached state can lag local verification; read stored signatures.
    let verification = match encryption.get_own_device().await {
        Ok(Some(device)) if device.is_cross_signed_by_owner() => VerificationStateView::Verified,
        Ok(Some(device)) => match encryption.get_user_identity(device.user_id()).await {
            Ok(Some(_)) => VerificationStateView::Unverified,
            _ => VerificationStateView::Unknown,
        },
        _ => VerificationStateView::Unknown,
    };

    EncryptionStatusView {
        verification,
        recovery: match encryption.recovery().state() {
            RecoveryState::Enabled => RecoveryStateView::Enabled,
            RecoveryState::Disabled => RecoveryStateView::Disabled,
            RecoveryState::Incomplete => RecoveryStateView::Incomplete,
            RecoveryState::Unknown => RecoveryStateView::Unknown,
        },
        cross_signing_ready,
        signing_keys,
        backup_unlocked,
        recovery_passphrase,
        account_data_key,
    }
}

pub(crate) async fn sign_out_safety(
    core: &SignedIn,
    client: &matrix_sdk::Client,
) -> SignOutSafetyView {
    let encryption = client.encryption();
    let backups = encryption.backups();
    let backup_uploaded = tokio::select! {
        uploaded = async {
            encryption.wait_for_e2ee_initialization_tasks().await;
            backups.are_enabled().await && backups.wait_for_steady_state().await.is_ok()
        } => uploaded,
        () = matrix_sdk::sleep::sleep(BACKUP_SETTLE_TIMEOUT) => false,
    };

    SignOutSafetyView {
        encryption: core
            .core()
            .with_open_stores(async || encryption_status(client).await)
            .await,
        backup_enabled: backups.are_enabled().await,
        backup_uploaded,
        has_encrypted_rooms: client
            .joined_rooms()
            .iter()
            .any(|room| !matches!(room.encryption_state(), EncryptionState::NotEncrypted)),
    }
}

async fn recovery_passphrase(client: &matrix_sdk::Client) -> bool {
    let account = client.account();
    let Ok(Some(default_key)) = account
        .account_data::<SecretStorageDefaultKeyEventContent>()
        .await
    else {
        return false;
    };
    let Ok(default_key) = default_key.deserialize() else {
        return false;
    };
    let Ok(Some(key)) = account
        .account_data_raw(GlobalAccountDataEventType::SecretStorageKey(
            default_key.key_id,
        ))
        .await
    else {
        return false;
    };
    key.get_field::<serde_json::Value>("passphrase")
        .is_ok_and(|passphrase| passphrase.is_some_and(|value| !value.is_null()))
}

impl Core {
    fn emit_verification(&self, user_id: &UserId, flow_id: &str, state: VerificationView) {
        tracing::info!(
            operation = "verification",
            phase = verification_phase(&state),
            "verification state changed"
        );
        self.emit(CoreEvent::Verification {
            user_id: user_id.to_owned(),
            flow_id: flow_id.to_owned(),
            state,
        });
    }
}

#[cfg(test)]
mod tests {
    use qrcode::{EcLevel, Version};

    use super::level_h_code;

    fn payload() -> Vec<u8> {
        let mut data = b"MATRIX\x02\x01".to_vec();
        let flow_id = b"a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
        data.extend_from_slice(&u16::try_from(flow_id.len()).unwrap().to_be_bytes());
        data.extend_from_slice(flow_id);
        data.extend((0..64).map(|byte: u8| byte.wrapping_mul(37)));
        data.extend((0..16).map(|byte: u8| byte.wrapping_mul(91)));
        data
    }

    #[test]
    fn a_verification_code_is_drawn_at_the_highest_correction_level() {
        let view = level_h_code(&payload()).unwrap();
        let width = usize::try_from(view.width).unwrap();

        assert_eq!(view.modules.len(), width * width);
        assert!(
            view.modules
                .chars()
                .all(|module| module == '0' || module == '1')
        );
        let smallest = (7..=40)
            .map(Version::Normal)
            .find(|version| {
                let mut bits = qrcode::bits::Bits::new(*version);
                bits.push_byte_data(&payload()).is_ok() && bits.push_terminator(EcLevel::H).is_ok()
            })
            .unwrap();
        assert_eq!(width, usize::try_from(smallest.width()).unwrap());
    }

    #[test]
    #[ignore = "writes the fixture the web decoder test reads"]
    fn write_the_web_fixture() {
        let view = level_h_code(&payload()).unwrap();
        let fixture = serde_json::json!({
            "payload": payload(),
            "code": { "width": view.width, "modules": view.modules },
        });
        std::fs::write(
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../src/lib/features/settings/verification-qr.fixture.json"
            ),
            serde_json::to_string(&fixture).unwrap(),
        )
        .unwrap();
    }
}
