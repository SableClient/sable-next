use std::time::Duration;

use matrix_sdk::Room;
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::{OwnedDeviceId, OwnedServerName, OwnedUserId, TransactionId};

use sable_model::rtc_slot::{LEGACY_SLOT_ID, SLOT_ID};

use super::membership::{self, CallMember, StickyMemberships};
use super::runtime::merge_sticky;
use super::{SlotLookup, sfu, sticky};
use crate::SignedIn;
use crate::protocol::{CallMode, CallModeReason, CallSessionId, RpcCode, RpcError};

fn select_mode(
    requested: Option<CallMode>,
    peer_modes: &[CallMode],
    matrix2_available: bool,
    can_send_legacy: bool,
) -> Result<(CallMode, CallModeReason), RpcError> {
    let legacy_peer = peer_modes.contains(&CallMode::Compatibility);
    Ok(match requested {
        Some(CallMode::Matrix2) if !matrix2_available => return Err(RpcCode::Unsupported.into()),
        Some(mode) => (mode, CallModeReason::Requested),
        None if matrix2_available && !can_send_legacy => {
            (CallMode::Matrix2, CallModeReason::StickyOnly)
        }
        None if legacy_peer => (CallMode::Compatibility, CallModeReason::LegacyPeer),
        None if matrix2_available && peer_modes.contains(&CallMode::Matrix2) => {
            (CallMode::Matrix2, CallModeReason::StickyPeer)
        }
        None => (CallMode::Compatibility, CallModeReason::Fresh),
    })
}

async fn sync_sticky(
    room: &Room,
    session: CallSessionId,
    encrypted: bool,
) -> (StickyMemberships, Option<sticky::StickySync>) {
    let mut sticky_members = StickyMemberships::default();
    let mut sticky_sync = None;
    let mut sync = sticky::StickySync::new(session.0);
    match sync.sync(room, Duration::ZERO).await {
        Ok(events) => {
            for event in events {
                event.apply(&mut sticky_members, encrypted, crate::now_ms());
            }
            sticky_sync = Some(sync);
        }
        Err(error) => {
            tracing::warn!(?error, "sticky call membership sync is unavailable");
        }
    }
    (sticky_members, sticky_sync)
}

fn matrix2_focus(
    own_transports: Vec<String>,
    members: &[CallMember],
) -> Option<(String, Option<OwnedServerName>)> {
    own_transports
        .into_iter()
        .next()
        .map(|url| (url, None))
        .or_else(|| {
            members.iter().find_map(|member| {
                let url = member.foci.first()?;
                let server = member.focus_servers.get(url)?;
                Some((url.clone(), Some(server.clone())))
            })
        })
}

fn own_member(
    user: OwnedUserId,
    device: OwnedDeviceId,
    mode: CallMode,
    slot: &'static str,
    service: String,
    focus_server: Option<OwnedServerName>,
) -> CallMember {
    let member_id = if mode == CallMode::Matrix2 {
        TransactionId::new().to_string()
    } else {
        sfu::livekit_identity(&user, &device)
    };
    let now = crate::now_ms();
    CallMember {
        identity: membership::backend_identity(&user, &device, &member_id, &service),
        alternate_identity: None,
        user_id: user,
        device_id: Some(device),
        member_id: Some(member_id),
        event_id: None,
        mode,
        slot,
        created_ts: now,
        joined_ts: now,
        expires_at_ms: None,
        foci: vec![service.clone()],
        screen_sharing: false,
        deafened: false,
        focus_servers: focus_server
            .map(|server| [(service, server)].into())
            .unwrap_or_default(),
    }
}

async fn call_slot(
    room: &Room,
    encrypted: bool,
    sticky: &mut Vec<CallMember>,
) -> (&'static str, SlotLookup) {
    let legacy = super::look_up_slot(room, encrypted, LEGACY_SLOT_ID).await;
    if legacy.closed() {
        sticky.retain(|member| member.slot != LEGACY_SLOT_ID);
    }
    if sticky.iter().any(|member| member.slot == SLOT_ID) {
        let lookup = super::look_up_slot(room, encrypted, SLOT_ID).await;
        if !lookup.closed() {
            return (SLOT_ID, lookup);
        }
        sticky.retain(|member| member.slot != SLOT_ID);
    }
    (LEGACY_SLOT_ID, legacy)
}

fn roster(slot: &str, sticky: &[CallMember], legacy: &[CallMember]) -> Vec<CallMember> {
    let mut members = if slot == LEGACY_SLOT_ID {
        legacy.to_vec()
    } else {
        Vec::new()
    };
    merge_sticky(
        &mut members,
        sticky
            .iter()
            .filter(|member| member.slot == slot)
            .cloned()
            .collect(),
    );
    members.sort_by_key(|member| member.created_ts);
    members
}

pub(super) async fn discover(
    core: &SignedIn,
    room: &Room,
    session: CallSessionId,
    configured: Option<String>,
    requested: Option<CallMode>,
) -> Result<Discovered, RpcError> {
    let client = room.client();
    let user = client.user_id().ok_or(RpcCode::NotLoggedIn)?.to_owned();
    let device = client.device_id().ok_or(RpcCode::NotLoggedIn)?.to_owned();
    let encrypted = core.core().room_is_encrypted(room).await?;
    let features = client.unstable_features().await.unwrap_or_default();
    let (mut sticky, sticky_sync) = if sticky::supported(&features) {
        sync_sticky(room, session, encrypted).await
    } else {
        (StickyMemberships::default(), None)
    };
    for event in sticky::live_events(room) {
        event.apply(&mut sticky, encrypted, crate::now_ms());
    }
    let mut sticky_members = sticky.members(crate::now_ms());
    let (slot, lookup) = call_slot(room, encrypted, &mut sticky_members).await;
    let legacy = membership::active_members(room).await;
    let mut members = roster(slot, &sticky_members, &legacy);
    let mut peers = legacy.clone();
    merge_sticky(&mut peers, sticky_members.clone());
    let mut peer_modes = Vec::new();
    for member in peers.iter().filter(|member| !member.is_own(&user, &device)) {
        if !peer_modes.contains(&member.mode) {
            peer_modes.push(member.mode);
        }
    }
    let sticky_available = super::matrix2_supported(&features);
    let matrix2_focus = if sticky_available {
        matrix2_focus(super::stable_transports(&client).await, &members)
    } else {
        None
    };
    let levels = room.power_levels_or_default().await;
    let matrix2_available = sticky_available
        && (requested.is_some()
            || (matrix2_focus.is_some()
                && super::can_send_member(room, &levels)
                && match lookup {
                    SlotLookup::Open | SlotLookup::Missing => true,
                    SlotLookup::Closed => super::may_open_slot(room, slot).await,
                    SlotLookup::Unsupported | SlotLookup::Unknown => false,
                }));
    let (mode, reason) = select_mode(
        requested,
        &peer_modes,
        matrix2_available,
        levels.user_can_send_state(&user, StateEventType::CallMember),
    )?;
    let (slot, focus) = if mode == CallMode::Matrix2 {
        (slot, matrix2_focus)
    } else {
        members = roster(LEGACY_SLOT_ID, &sticky_members, &legacy);
        let service = core.resolve_focus(&members, configured, room).await;
        (LEGACY_SLOT_ID, service.map(|service| (service, None)))
    };
    let (service, focus_server) = focus.ok_or(RpcCode::NoCallFocus)?;
    Ok(Discovered {
        own: own_member(user, device, mode, slot, service, focus_server),
        members,
        sticky,
        sticky_sync,
        mode_info: ModeInfo {
            reason,
            sticky_available,
            peer_modes,
        },
    })
}

pub(super) struct Discovered {
    pub(super) own: CallMember,
    pub(super) members: Vec<CallMember>,
    pub(super) sticky: StickyMemberships,
    pub(super) sticky_sync: Option<sticky::StickySync>,
    pub(super) mode_info: ModeInfo,
}

pub(super) struct ModeInfo {
    pub(super) reason: CallModeReason,
    pub(super) sticky_available: bool,
    pub(super) peer_modes: Vec<CallMode>,
}

#[cfg(test)]
#[path = "discover_tests.rs"]
mod tests;
