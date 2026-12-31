use std::collections::BTreeMap;

use crate::now_ms;
use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use matrix_sdk::Room;
use matrix_sdk::ruma::events::macros::EventContent;
use matrix_sdk::ruma::events::{AnyToDeviceEventContent, StaticEventContent as _};
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{DeviceId, OwnedDeviceId, OwnedRoomId, OwnedUserId};
use matrix_sdk_base::crypto::CollectStrategy;
use sable_model::rtc_slot::LEGACY_SLOT_ID;
use serde::{Deserialize, Serialize};

use super::membership::CallMember;
use crate::protocol::CallMode;

pub(crate) const KEY_BYTES: usize = 32;
const MIN_LEGACY_KEY_BYTES: usize = 16;
pub(crate) const ROTATION_GRACE_MS: u64 = 10_000;
pub(crate) const USE_KEY_DELAY_MS: u64 = 5_000;
pub(crate) const RESHARE_INTERVAL_MS: u64 = 60_000;
const USE_KEY_OVERDUE_MS: u64 = USE_KEY_DELAY_MS + 2_000;
const KEY_ROTATION_INTERVAL_MS: u64 = 3_600_000;
const UNCONFIRMED_KEYS: usize = 16;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct KeyPayload {
    pub(crate) index: u8,
    pub(crate) key: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct MemberRef {
    pub(crate) claimed_device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct SessionRef {
    pub(crate) call_id: String,
    pub(crate) application: String,
    pub(crate) scope: String,
}

impl Default for SessionRef {
    fn default() -> Self {
        Self {
            call_id: String::new(),
            application: "m.call".to_owned(),
            scope: "m.room".to_owned(),
        }
    }
}

impl SessionRef {
    pub(crate) fn is_legacy_room_call(&self) -> bool {
        self.call_id.is_empty() && self.application == "m.call" && self.scope == "m.room"
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, EventContent)]
#[ruma_event(type = "io.element.call.encryption_keys", kind = ToDevice)]
pub(crate) struct ToDeviceCallEncryptionKeysEventContent {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) media_key: Option<KeyPayload>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) keys: Option<KeyPayload>,
    pub(crate) room_id: OwnedRoomId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) member_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) member: Option<MemberRef>,
    #[serde(default)]
    pub(crate) session: SessionRef,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sent_ts: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize, EventContent)]
#[ruma_event(type = "m.rtc.encryption_key", kind = ToDevice)]
pub(crate) struct ToDeviceRtcEncryptionKeyEventContent {
    pub(crate) room_id: OwnedRoomId,
    pub(crate) member_id: String,
    pub(crate) media_key: KeyPayload,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) member: Option<MemberRef>,
}

pub(crate) struct ReceivedKey {
    pub(crate) mode: CallMode,
    pub(crate) member_id: Option<String>,
    pub(crate) claimed_device_id: Option<String>,
    pub(crate) sent_ts: Option<u64>,
    pub(crate) index: u8,
    pub(crate) key: Vec<u8>,
}

impl ReceivedKey {
    pub(crate) fn matrix2(content: ToDeviceRtcEncryptionKeyEventContent) -> Option<Self> {
        Some(Self {
            mode: CallMode::Matrix2,
            member_id: Some(content.member_id),
            claimed_device_id: content.member.map(|member| member.claimed_device_id),
            sent_ts: None,
            index: content.media_key.index,
            key: decode_key(&content.media_key.key, KEY_BYTES)?,
        })
    }

    pub(crate) fn legacy(content: &ToDeviceCallEncryptionKeysEventContent) -> Option<Self> {
        if !content.session.is_legacy_room_call() {
            return None;
        }
        let payload = content.key()?;
        Some(Self {
            mode: CallMode::Compatibility,
            member_id: content.member_id().map(str::to_owned),
            claimed_device_id: content.claimed_device_id().map(str::to_owned),
            sent_ts: content.sent_ts,
            index: payload.index,
            key: decode_key(&payload.key, MIN_LEGACY_KEY_BYTES)?,
        })
    }
}

impl ToDeviceCallEncryptionKeysEventContent {
    pub(crate) fn key(&self) -> Option<&KeyPayload> {
        self.media_key.as_ref().or(self.keys.as_ref())
    }

    pub(crate) fn member_id(&self) -> Option<&str> {
        self.member_id
            .as_deref()
            .or_else(|| self.member.as_ref()?.id.as_deref())
    }

    pub(crate) fn claimed_device_id(&self) -> Option<&str> {
        self.member
            .as_ref()
            .map(|member| member.claimed_device_id.as_str())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct OutboundKey {
    pub(crate) key: [u8; KEY_BYTES],
    pub(crate) index: u8,
    pub(crate) created_ts: u64,
    pub(crate) shared_with: Vec<CallMember>,
    pub(crate) failed: Vec<CallMember>,
}

impl OutboundKey {
    pub(crate) fn generate(index: u8, created_ts: u64) -> Result<Self, getrandom::Error> {
        let mut key = [0u8; KEY_BYTES];
        getrandom::fill(&mut key)?;
        Ok(Self {
            key,
            index,
            created_ts,
            shared_with: Vec::new(),
            failed: Vec::new(),
        })
    }

    pub(crate) const fn next_index(current: Option<&Self>) -> u8 {
        match current {
            Some(key) => key.index.wrapping_add(1),
            None => 0,
        }
    }

    pub(crate) fn encoded(&self) -> String {
        STANDARD_NO_PAD.encode(self.key)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Rollout {
    Unchanged,
    Share { targets: Vec<CallMember> },
    Rotate { targets: Vec<CallMember> },
}

pub(crate) fn plan_rollout(
    current: Option<&OutboundKey>,
    members: &[CallMember],
    now_ms: u64,
    grace_ms: u64,
) -> Rollout {
    let Some(current) = current else {
        return Rollout::Rotate {
            targets: members.to_vec(),
        };
    };

    let still_valid: Vec<&CallMember> = current
        .shared_with
        .iter()
        .filter(|shared| !rejoined(shared, members))
        .collect();

    let anyone_left = still_valid
        .iter()
        .any(|shared| !members.iter().any(|member| member.same_generation(shared)));
    if anyone_left || now_ms.saturating_sub(current.created_ts) >= KEY_ROTATION_INTERVAL_MS {
        return Rollout::Rotate {
            targets: members.to_vec(),
        };
    }

    let (retry, fresh): (Vec<CallMember>, Vec<CallMember>) = members
        .iter()
        .filter(|member| {
            !still_valid
                .iter()
                .any(|shared| shared.same_generation(member))
        })
        .cloned()
        .partition(|member| {
            current
                .failed
                .iter()
                .any(|failed| failed.same_generation(member))
        });

    if fresh.is_empty() {
        return if retry.is_empty() {
            Rollout::Unchanged
        } else {
            Rollout::Share { targets: retry }
        };
    }

    if now_ms.saturating_sub(current.created_ts) < grace_ms {
        Rollout::Share {
            targets: [fresh, retry].concat(),
        }
    } else {
        Rollout::Rotate {
            targets: members.to_vec(),
        }
    }
}

pub(crate) fn rotation_wait_ms(
    current: Option<&OutboundKey>,
    now_ms: u64,
    delay_ms: u64,
) -> Option<u64> {
    let age = now_ms.saturating_sub(current?.created_ts);
    (age < delay_ms).then(|| delay_ms - age)
}

fn rejoined(shared: &CallMember, members: &[CallMember]) -> bool {
    members.iter().any(|member| {
        member.user_id == shared.user_id
            && member.device_id == shared.device_id
            && !member.same_generation(shared)
    })
}

pub(crate) struct Announcement {
    pub(crate) identity: String,
    pub(crate) index: u8,
    pub(crate) encoded: String,
}

pub(crate) enum Rolled {
    Nothing,
    Shared,
    Reshared,
    Deferred {
        wait_ms: u64,
    },
    Rotated {
        announcement: Announcement,
        first: bool,
    },
}

pub(crate) struct KeyDistributor {
    room_id: OwnedRoomId,
    user_id: OwnedUserId,
    device_id: OwnedDeviceId,
    member_id: String,
    identity: String,
    outbound: Option<OutboundKey>,
    in_use: Option<OutboundKey>,
    unconfirmed: Vec<OutboundKey>,
    last_sent_ms: u64,
    /// Paces the server query for a device that stays unknown across roster refreshes.
    device_queries: BTreeMap<OwnedUserId, u64>,
    slot: &'static str,
}

impl KeyDistributor {
    pub(crate) const fn new(
        room_id: OwnedRoomId,
        user_id: OwnedUserId,
        device_id: OwnedDeviceId,
        member_id: String,
        identity: String,
        slot: &'static str,
    ) -> Self {
        Self {
            room_id,
            user_id,
            device_id,
            member_id,
            identity,
            outbound: None,
            in_use: None,
            unconfirmed: Vec::new(),
            last_sent_ms: 0,
            device_queries: BTreeMap::new(),
            slot,
        }
    }

    #[cfg(test)]
    pub(crate) fn identity(&self) -> &str {
        &self.identity
    }

    pub(crate) fn set_identity(&mut self, identity: String) {
        self.identity = identity;
    }

    pub(crate) fn confirm_in_use(&mut self, index: u8) {
        let Some(position) = self.unconfirmed.iter().position(|key| key.index == index) else {
            return;
        };
        self.in_use = Some(self.unconfirmed.remove(position));
        self.unconfirmed.drain(..position);
    }

    fn superseded_in_use(&self) -> Option<OutboundKey> {
        let in_use = self.in_use.as_ref()?;
        let outbound = self.outbound.as_ref()?;
        let overdue = self.unconfirmed.first().is_some_and(|waiting| {
            now_ms().saturating_sub(waiting.created_ts) >= USE_KEY_OVERDUE_MS
        });
        (overdue && in_use.key != outbound.key).then(|| in_use.clone())
    }

    async fn share_in_use(&mut self, room: &Room, targets: &[CallMember]) {
        if let Some(in_use) = self.superseded_in_use() {
            self.send(room, &in_use, targets).await;
        }
    }

    pub(crate) async fn roll(&mut self, room: &Room, members: &[CallMember]) -> Rolled {
        let reshare_due = self.outbound.is_some()
            && now_ms().saturating_sub(self.last_sent_ms) >= RESHARE_INTERVAL_MS;
        match plan_rollout(self.outbound.as_ref(), members, now_ms(), ROTATION_GRACE_MS) {
            Rollout::Unchanged | Rollout::Share { .. } if reshare_due => {
                self.share_current(room, members).await;
                self.last_sent_ms = now_ms();
                Rolled::Reshared
            }
            Rollout::Unchanged => Rolled::Nothing,
            Rollout::Share { targets } => {
                if self.share_current(room, &targets).await {
                    Rolled::Shared
                } else {
                    Rolled::Nothing
                }
            }
            Rollout::Rotate { targets } => {
                if let Some(wait_ms) =
                    rotation_wait_ms(self.outbound.as_ref(), now_ms(), USE_KEY_DELAY_MS)
                {
                    let fresh = self.unshared(&targets);
                    self.share_current(room, &fresh).await;
                    return Rolled::Deferred { wait_ms };
                }
                let first = self.outbound.is_none();
                let index = OutboundKey::next_index(self.outbound.as_ref());
                let Ok(mut key) = OutboundKey::generate(index, now_ms()) else {
                    tracing::error!("no entropy available for a call encryption key");
                    return Rolled::Nothing;
                };

                let reached = self.send(room, &key, &targets).await;
                self.last_sent_ms = now_ms();
                key.created_ts = self.last_sent_ms;
                self.unconfirmed.push(OutboundKey {
                    shared_with: Vec::new(),
                    failed: Vec::new(),
                    ..key.clone()
                });
                if self.unconfirmed.len() > UNCONFIRMED_KEYS {
                    self.unconfirmed.remove(0);
                }

                let announcement = Announcement {
                    identity: self.identity.clone(),
                    index: key.index,
                    encoded: key.encoded(),
                };
                let failed = unreached(&targets, &reached);
                warn_unreached(&failed, &[]);
                self.outbound = Some(OutboundKey {
                    failed,
                    shared_with: reached,
                    ..key
                });
                self.share_in_use(room, &targets).await;
                Rolled::Rotated {
                    announcement,
                    first,
                }
            }
        }
    }

    fn unshared(&self, members: &[CallMember]) -> Vec<CallMember> {
        let shared = self
            .outbound
            .as_ref()
            .map_or(&[][..], |key| &key.shared_with);
        members
            .iter()
            .filter(|member| !shared.iter().any(|shared| shared.same_generation(member)))
            .cloned()
            .collect()
    }

    /// Whether any of `targets` was sent the key.
    async fn share_current(&mut self, room: &Room, targets: &[CallMember]) -> bool {
        let Some(key) = self.outbound.clone() else {
            return false;
        };
        if targets.is_empty() {
            return false;
        }
        let reached = self.send(room, &key, targets).await;
        let sent = !reached.is_empty();
        self.share_in_use(room, targets).await;
        if let Some(outbound) = self.outbound.as_mut() {
            let unreached = unreached(targets, &reached);
            warn_unreached(&unreached, &outbound.failed);
            outbound
                .failed
                .retain(|failed| !targets.iter().any(|target| target.same_generation(failed)));
            outbound.failed.extend(unreached);
            outbound
                .shared_with
                .retain(|shared| !reached.iter().any(|member| member.same_generation(shared)));
            outbound.shared_with.extend(reached);
        }
        sent
    }

    fn key_event(
        &self,
        key: &OutboundKey,
        mode: CallMode,
    ) -> Result<(&'static str, Raw<AnyToDeviceEventContent>), serde_json::Error> {
        let payload = KeyPayload {
            index: key.index,
            key: key.encoded(),
        };
        if mode == CallMode::Matrix2 {
            let content = ToDeviceRtcEncryptionKeyEventContent {
                room_id: self.room_id.clone(),
                member_id: self.member_id.clone(),
                media_key: payload,
                member: (self.slot == LEGACY_SLOT_ID).then(|| MemberRef {
                    claimed_device_id: self.device_id.to_string(),
                    id: None,
                }),
            };
            return Ok((
                ToDeviceRtcEncryptionKeyEventContent::TYPE,
                Raw::new(&content)?.cast_unchecked(),
            ));
        }
        let content = ToDeviceCallEncryptionKeysEventContent {
            media_key: Some(payload.clone()),
            keys: Some(payload),
            room_id: self.room_id.clone(),
            member_id: Some(self.member_id.clone()),
            member: Some(MemberRef {
                claimed_device_id: self.device_id.to_string(),
                id: Some(self.member_id.clone()),
            }),
            session: SessionRef::default(),
            sent_ts: Some(now_ms()),
        };
        Ok((
            ToDeviceCallEncryptionKeysEventContent::TYPE,
            Raw::new(&content)?.cast_unchecked(),
        ))
    }

    fn device_query_due(&mut self, user_id: &OwnedUserId, now_ms: u64) -> bool {
        let due = self
            .device_queries
            .get(user_id)
            .is_none_or(|asked| now_ms.saturating_sub(*asked) >= RESHARE_INTERVAL_MS);
        if due {
            self.device_queries.insert(user_id.clone(), now_ms);
        }
        due
    }

    fn report_unknown_device(&self, target: &CallMember, device_id: &DeviceId) {
        let retried = self.outbound.as_ref().is_some_and(|outbound| {
            outbound
                .failed
                .iter()
                .any(|failed| failed.same_generation(target))
        });
        if retried {
            tracing::debug!(
                user_id = %target.user_id,
                device_id = %device_id,
                "call member device is still unknown"
            );
        } else {
            tracing::warn!(
                reported = true,
                user_id = %target.user_id,
                device_id = %device_id,
                "call member device is unknown, cannot send it a media key"
            );
        }
    }

    async fn send(
        &mut self,
        room: &Room,
        key: &OutboundKey,
        targets: &[CallMember],
    ) -> Vec<CallMember> {
        let encryption = room.client().encryption();
        let mut devices = Vec::new();
        let mut reached = Vec::new();
        let now = now_ms();
        for target in targets {
            if target.is_own(&self.user_id, &self.device_id) {
                reached.push(target.clone());
                continue;
            }
            let Some(device_id) = target.device_id.as_deref() else {
                continue;
            };
            let mut device = encryption.get_device(&target.user_id, device_id).await;
            if matches!(device, Ok(None)) && self.device_query_due(&target.user_id, now) {
                if let Err(error) = encryption.request_user_identity(&target.user_id).await {
                    tracing::warn!(?error, "could not query a call member's devices");
                }
                device = encryption.get_device(&target.user_id, device_id).await;
            }
            match device {
                Ok(Some(device))
                    if target.mode == CallMode::Matrix2 && !device.is_cross_signed_by_owner() =>
                {
                    tracing::debug!(
                        user_id = %target.user_id,
                        device_id = %device_id,
                        "not sending the media key to a device its owner did not sign"
                    );
                }
                Ok(Some(device)) => {
                    devices.push((target.mode, device));
                    reached.push(target.clone());
                }
                Ok(None) => self.report_unknown_device(target, device_id),
                Err(error) => tracing::warn!(?error, "could not look up a call member device"),
            }
        }

        for mode in [CallMode::Matrix2, CallMode::Compatibility] {
            let devices: Vec<_> = devices
                .iter()
                .filter(|(format, _)| *format == mode)
                .map(|(_, device)| device)
                .collect();
            if devices.is_empty() {
                continue;
            }
            tracing::debug!(
                index = key.index,
                devices = devices.len(),
                ?mode,
                "sending the call media key"
            );
            let unreached = |member: &CallMember| {
                member.mode == mode && !member.is_own(&self.user_id, &self.device_id)
            };
            let Ok((event_type, content)) = self.key_event(key, mode) else {
                tracing::error!("could not serialize a call media key");
                reached.retain(|member| !unreached(member));
                continue;
            };
            match encryption
                .encrypt_and_send_raw_to_device(
                    devices,
                    event_type,
                    content,
                    CollectStrategy::AllDevices,
                )
                .await
            {
                Ok(failures) if failures.is_empty() => {}
                Ok(failures) => {
                    tracing::warn!(
                        reported = true,
                        count = failures.len(),
                        "some call members did not receive the media key"
                    );
                    reached.retain(|member| {
                        !failures.iter().any(|(user_id, device_id)| {
                            *user_id == member.user_id
                                && member.device_id.as_deref() == Some(device_id.as_ref())
                        })
                    });
                }
                Err(error) => {
                    tracing::warn!(reported = true, ?error, "could not send the call media key");
                    reached.retain(|member| !unreached(member));
                }
            }
        }
        reached
    }
}

fn unreached(targets: &[CallMember], reached: &[CallMember]) -> Vec<CallMember> {
    targets
        .iter()
        .filter(|target| !reached.contains(target))
        .cloned()
        .collect()
}

fn warn_unreached(unreached: &[CallMember], known: &[CallMember]) {
    for member in unreached
        .iter()
        .filter(|member| !known.iter().any(|known| known.same_generation(member)))
    {
        tracing::warn!(
            reported = true,
            user_id = %member.user_id,
            device_id = ?member.device_id,
            "a call member did not receive the media key"
        );
    }
}

fn decode_key(encoded: &str, min_bytes: usize) -> Option<Vec<u8>> {
    STANDARD
        .decode(encoded)
        .or_else(|_| STANDARD_NO_PAD.decode(encoded))
        .ok()
        .filter(|key| key.len() >= min_bytes)
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::{owned_room_id, owned_user_id};

    use super::super::membership::CallMember;
    use super::{
        KEY_BYTES, KeyDistributor, MIN_LEGACY_KEY_BYTES, OutboundKey, ReceivedKey, Rollout,
        SessionRef, ToDeviceCallEncryptionKeysEventContent, decode_key, plan_rollout,
        rotation_wait_ms,
    };
    use crate::protocol::CallMode;
    use sable_model::rtc_slot::{LEGACY_SLOT_ID, SLOT_ID};

    fn member(device: &str, created_ts: u64) -> CallMember {
        CallMember {
            user_id: owned_user_id!("@kris:localhost"),
            device_id: Some(device.into()),
            member_id: None,
            event_id: None,
            identity: format!("@kris:localhost:{device}"),
            alternate_identity: None,
            mode: CallMode::Compatibility,
            slot: LEGACY_SLOT_ID,
            created_ts,
            joined_ts: created_ts,
            expires_at_ms: None,
            foci: Vec::new(),
            screen_sharing: false,
            deafened: false,
            focus_servers: std::collections::HashMap::default(),
        }
    }

    fn key_shared_with(members: &[CallMember], created_ts: u64) -> OutboundKey {
        OutboundKey {
            key: [7u8; KEY_BYTES],
            index: 3,
            created_ts,
            shared_with: members.to_vec(),
            failed: Vec::new(),
        }
    }

    #[test]
    fn test_the_first_key_goes_to_everyone() {
        let members = vec![member("LAPTOP", 100), member("PHONE", 100)];

        assert_eq!(
            plan_rollout(None, &members, 1_000, 10_000),
            Rollout::Rotate { targets: members }
        );
    }

    #[test]
    fn test_a_leaver_rotates_the_key_for_everyone_still_here() {
        let laptop = member("LAPTOP", 100);
        let phone = member("PHONE", 100);
        let current = key_shared_with(&[laptop.clone(), phone], 1_000);

        assert_eq!(
            plan_rollout(Some(&current), std::slice::from_ref(&laptop), 1_100, 10_000),
            Rollout::Rotate {
                targets: vec![laptop]
            },
            "a device that left keeps the old key, so it must stop working"
        );
    }

    #[test]
    fn test_a_fresh_key_is_shared_with_a_joiner_rather_than_rotated() {
        let laptop = member("LAPTOP", 100);
        let phone = member("PHONE", 200);
        let current = key_shared_with(std::slice::from_ref(&laptop), 1_000);

        assert_eq!(
            plan_rollout(Some(&current), &[laptop, phone.clone()], 1_500, 10_000),
            Rollout::Share {
                targets: vec![phone]
            }
        );
    }

    #[test]
    fn test_a_stale_key_rotates_for_a_joiner() {
        let laptop = member("LAPTOP", 100);
        let phone = member("PHONE", 200);
        let current = key_shared_with(std::slice::from_ref(&laptop), 1_000);
        let members = vec![laptop, phone];

        assert_eq!(
            plan_rollout(Some(&current), &members, 20_000, 10_000),
            Rollout::Rotate { targets: members }
        );
    }

    #[test]
    fn test_nothing_moves_when_the_roster_is_unchanged() {
        let members = vec![member("LAPTOP", 100)];
        let current = key_shared_with(&members, 1_000);

        assert_eq!(
            plan_rollout(Some(&current), &members, 1_100, 10_000),
            Rollout::Unchanged
        );
    }

    #[test]
    fn an_unchanged_roster_rotates_after_the_key_lifetime() {
        let members = vec![member("LAPTOP", 100)];
        let current = key_shared_with(&members, 1_000);
        assert_eq!(
            plan_rollout(
                Some(&current),
                &members,
                1_000 + super::KEY_ROTATION_INTERVAL_MS - 1,
                10_000
            ),
            Rollout::Unchanged
        );
        assert_eq!(
            plan_rollout(
                Some(&current),
                &members,
                1_000 + super::KEY_ROTATION_INTERVAL_MS,
                10_000
            ),
            Rollout::Rotate { targets: members }
        );
    }

    #[test]
    fn test_a_rejoin_is_resent_to_even_though_the_device_is_the_same() {
        let before = member("PHONE", 100);
        let after = member("PHONE", 500);
        let current = key_shared_with(&[before], 1_000);

        assert_eq!(
            plan_rollout(Some(&current), std::slice::from_ref(&after), 1_100, 10_000),
            Rollout::Share {
                targets: vec![after]
            },
            "a rejoiner cleared its keys, so it needs the current one again"
        );
    }

    #[test]
    fn test_a_renewed_sticky_membership_is_not_a_rejoin() {
        let sticky = |created_ts| CallMember {
            member_id: Some("member".to_owned()),
            event_id: None,
            mode: CallMode::Matrix2,
            ..member("PHONE", created_ts)
        };
        let current = key_shared_with(&[sticky(100)], 1_000);

        assert_eq!(
            plan_rollout(Some(&current), &[sticky(3_600_100)], 3_600_200, 10_000),
            Rollout::Unchanged,
            "a renewal keeps its member id, so it still holds the current key"
        );
    }

    #[test]
    fn test_a_member_that_could_not_be_reached_does_not_rotate_the_key_again() {
        let laptop = member("LAPTOP", 100);
        let ghost = member("GHOST", 200);
        let members = vec![laptop.clone(), ghost.clone()];
        let current = OutboundKey {
            failed: vec![ghost.clone()],
            ..key_shared_with(std::slice::from_ref(&laptop), 1_000)
        };

        assert_eq!(
            plan_rollout(Some(&current), &members, 20_000, 10_000),
            Rollout::Share {
                targets: vec![ghost]
            },
            "a retry is not a new joiner, so it must not force a rotation"
        );
    }

    #[test]
    fn test_a_new_joiner_still_rotates_a_stale_key_beside_a_failed_member() {
        let laptop = member("LAPTOP", 100);
        let ghost = member("GHOST", 200);
        let phone = member("PHONE", 300);
        let members = vec![laptop.clone(), ghost.clone(), phone];
        let current = OutboundKey {
            failed: vec![ghost],
            ..key_shared_with(std::slice::from_ref(&laptop), 1_000)
        };

        assert_eq!(
            plan_rollout(Some(&current), &members, 20_000, 10_000),
            Rollout::Rotate { targets: members }
        );
    }

    #[test]
    fn test_the_index_wraps_rather_than_overflowing() {
        let last = OutboundKey {
            key: [0u8; KEY_BYTES],
            index: u8::MAX,
            created_ts: 0,
            shared_with: Vec::new(),
            failed: Vec::new(),
        };

        assert_eq!(OutboundKey::next_index(Some(&last)), 0);
        assert_eq!(OutboundKey::next_index(None), 0);
    }

    #[test]
    fn test_a_key_survives_the_round_trip_padded_or_not() {
        let key = OutboundKey {
            key: [9u8; KEY_BYTES],
            index: 0,
            created_ts: 0,
            shared_with: Vec::new(),
            failed: Vec::new(),
        };
        let encoded = key.encoded();

        assert_eq!(
            decode_key(&encoded, KEY_BYTES).as_deref(),
            Some(&key.key[..])
        );
        assert_eq!(
            decode_key(encoded.trim_end_matches('='), KEY_BYTES).as_deref(),
            Some(&key.key[..])
        );
        assert_eq!(decode_key("", MIN_LEGACY_KEY_BYTES), None);
    }

    #[test]
    fn test_missing_key_session_uses_the_legacy_room_call() {
        let content =
            serde_json::from_value::<ToDeviceCallEncryptionKeysEventContent>(serde_json::json!({
                "keys": { "index": 0, "key": "CQkJCQkJCQkJCQkJCQkJCQ==" },
                "room_id": "!room:example.org",
                "member": { "claimed_device_id": "DEVICE" },
                "sent_ts": 0
            }));

        assert!(content.is_ok_and(|content| content.session.is_legacy_room_call()));
    }

    #[test]
    fn test_the_updated_format_without_sent_ts_or_session_is_accepted() {
        let content =
            serde_json::from_value::<ToDeviceCallEncryptionKeysEventContent>(serde_json::json!({
                "room_id": "!room:example.org",
                "member_id": "member",
                "media_key": { "index": 4, "key": "CQkJCQkJCQkJCQkJCQkJCQ==" },
                "member": { "claimed_device_id": "DEVICE" }
            }))
            .unwrap();

        assert_eq!(content.key().map(|key| key.index), Some(4));
        assert_eq!(content.member_id(), Some("member"));
        assert_eq!(content.claimed_device_id(), Some("DEVICE"));
        assert!(content.session.is_legacy_room_call());
        assert_eq!(content.sent_ts, None);
    }

    #[test]
    fn test_the_specified_format_without_a_member_object_is_accepted() {
        let content =
            serde_json::from_value::<ToDeviceCallEncryptionKeysEventContent>(serde_json::json!({
                "room_id": "!room:example.org",
                "member_id": "member",
                "media_key": { "index": 255, "key": "CQkJCQkJCQkJCQkJCQkJCQ" }
            }))
            .unwrap();

        assert_eq!(content.key().map(|key| key.index), Some(255));
        assert_eq!(content.member_id(), Some("member"));
        assert_eq!(content.claimed_device_id(), None);
    }

    #[test]
    fn a_matrix2_key_has_at_least_32_bytes_and_a_legacy_key_16() {
        use base64::Engine as _;
        use base64::engine::general_purpose::STANDARD_NO_PAD;

        for length in [15, 16, 31, 32, 64] {
            let content = serde_json::json!({
                "room_id": "!room:example.org", "member_id": "member",
                "media_key": {"index": 1, "key": STANDARD_NO_PAD.encode(vec![5; length])}
            });
            assert_eq!(
                ReceivedKey::matrix2(serde_json::from_value(content.clone()).unwrap()).is_some(),
                length >= 32,
            );
            assert_eq!(
                ReceivedKey::legacy(&serde_json::from_value(content).unwrap()).is_some(),
                length >= 16,
            );
        }
    }

    #[test]
    fn test_the_deprecated_format_still_resolves_the_key_and_member() {
        let content =
            serde_json::from_value::<ToDeviceCallEncryptionKeysEventContent>(serde_json::json!({
                "keys": { "index": 2, "key": "CQkJCQkJCQkJCQkJCQkJCQ==" },
                "room_id": "!room:example.org",
                "member": { "claimed_device_id": "DEVICE", "id": "old" },
                "sent_ts": 5
            }))
            .unwrap();

        assert_eq!(content.key().map(|key| key.index), Some(2));
        assert_eq!(content.member_id(), Some("old"));
    }

    #[test]
    fn a_sent_legacy_key_carries_both_formats_for_older_receivers() {
        let distributor = KeyDistributor::new(
            owned_room_id!("!room:example.org"),
            owned_user_id!("@kris:localhost"),
            "LAPTOP".into(),
            "member".to_owned(),
            "@kris:localhost:LAPTOP".to_owned(),
            LEGACY_SLOT_ID,
        );
        let key = OutboundKey::generate(6, 0).unwrap();

        let (event_type, content) = distributor
            .key_event(&key, CallMode::Compatibility)
            .unwrap();
        let content: serde_json::Value = content.deserialize_as_unchecked().unwrap();

        assert_eq!(event_type, "io.element.call.encryption_keys");

        assert_eq!(content["media_key"], content["keys"]);
        assert_eq!(content["media_key"]["index"], 6);
        assert_eq!(content["member_id"], "member");
        assert_eq!(content["member"]["id"], "member");
        assert!(!content["media_key"]["key"].as_str().unwrap().ends_with('='));
        assert_eq!(content["member"]["claimed_device_id"], "LAPTOP");
        assert!(content["sent_ts"].is_u64());
    }

    #[test]
    fn a_sent_matrix2_key_has_only_the_specified_fields() {
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!room:example.org"),
            owned_user_id!("@kris:localhost"),
            "LAPTOP".into(),
            "member".to_owned(),
            "identity".to_owned(),
            SLOT_ID,
        );
        let key = OutboundKey::generate(6, 0).unwrap();

        let (event_type, content) = distributor.key_event(&key, CallMode::Matrix2).unwrap();

        assert_eq!(event_type, "m.rtc.encryption_key");
        assert_eq!(
            content
                .deserialize_as_unchecked::<serde_json::Value>()
                .unwrap(),
            serde_json::json!({
                "room_id": "!room:example.org",
                "member_id": "member",
                "media_key": {"index": 6, "key": key.encoded()},
            })
        );

        distributor.slot = LEGACY_SLOT_ID;
        let (_, content) = distributor.key_event(&key, CallMode::Matrix2).unwrap();
        assert_eq!(
            content
                .deserialize_as_unchecked::<serde_json::Value>()
                .unwrap()["member"],
            serde_json::json!({"claimed_device_id": "LAPTOP"})
        );
    }

    #[test]
    fn test_the_updated_key_wins_over_the_deprecated_one() {
        let content =
            serde_json::from_value::<ToDeviceCallEncryptionKeysEventContent>(serde_json::json!({
                "media_key": { "index": 3, "key": "CQkJCQkJCQkJCQkJCQkJCQ==" },
                "keys": { "index": 1, "key": "CQkJCQkJCQkJCQkJCQkJCQ==" },
                "room_id": "!room:example.org",
                "member_id": "new",
                "member": { "claimed_device_id": "DEVICE", "id": "old" }
            }))
            .unwrap();

        assert_eq!(content.key().map(|key| key.index), Some(3));
        assert_eq!(content.member_id(), Some("new"));
    }

    #[test]
    fn test_only_the_legacy_room_call_session_is_accepted() {
        assert!(SessionRef::default().is_legacy_room_call());
        assert!(
            !SessionRef {
                application: "m.other".to_owned(),
                ..SessionRef::default()
            }
            .is_legacy_room_call()
        );
        assert!(
            !SessionRef {
                scope: "m.space".to_owned(),
                ..SessionRef::default()
            }
            .is_legacy_room_call()
        );
        assert!(
            !SessionRef {
                call_id: "call".to_owned(),
                ..SessionRef::default()
            }
            .is_legacy_room_call()
        );
    }

    #[test]
    fn test_a_rotation_waits_until_the_previous_key_is_in_use() {
        let key = OutboundKey::generate(0, 1_000).unwrap();

        assert_eq!(rotation_wait_ms(None, 1_000, 5_000), None);
        assert_eq!(rotation_wait_ms(Some(&key), 1_000, 5_000), Some(5_000));
        assert_eq!(rotation_wait_ms(Some(&key), 3_000, 5_000), Some(3_000));
        assert_eq!(rotation_wait_ms(Some(&key), 6_000, 5_000), None);
        assert_eq!(rotation_wait_ms(Some(&key), 500, 5_000), Some(5_000));
    }
}

#[cfg(test)]
#[cfg(not(target_family = "wasm"))]
mod sdk_tests {
    use matrix_sdk::ruma::{device_id, owned_room_id, owned_user_id, room_id, user_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use serde_json::json;
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    use super::super::membership::CallMember;
    use super::{
        KeyDistributor, OutboundKey, RESHARE_INTERVAL_MS, Rolled, USE_KEY_OVERDUE_MS, now_ms,
    };
    use crate::protocol::CallMode;
    use sable_model::rtc_slot::{LEGACY_SLOT_ID, SLOT_ID};

    fn member(user_id: &str, device_id: &str) -> CallMember {
        CallMember {
            user_id: user_id.try_into().unwrap(),
            device_id: Some(device_id.into()),
            member_id: None,
            event_id: None,
            identity: format!("{user_id}:{device_id}"),
            alternate_identity: None,
            mode: CallMode::Compatibility,
            slot: LEGACY_SLOT_ID,
            created_ts: 100,
            joined_ts: 100,
            expires_at_ms: None,
            foci: Vec::new(),
            screen_sharing: false,
            deafened: false,
            focus_servers: std::collections::HashMap::default(),
        }
    }

    #[tokio::test]
    async fn a_media_key_reaches_a_device_the_store_has_not_seen() {
        let server = MatrixMockServer::new().await;
        server.mock_crypto_endpoints_preset().await;
        let alice = server
            .client_builder_for_crypto_end_to_end(
                user_id!("@alice:example.org"),
                device_id!("ALICE"),
            )
            .build()
            .await;
        let bob = server
            .client_builder_for_crypto_end_to_end(user_id!("@bob:example.org"), device_id!("BOB"))
            .build()
            .await;
        server.mock_sync().ok_and_run(&bob, |_| {}).await;
        let room = server
            .sync_joined_room(&alice, room_id!("!call:example.org"))
            .await;
        assert!(
            alice
                .encryption()
                .get_device(user_id!("@bob:example.org"), device_id!("BOB"))
                .await
                .unwrap()
                .is_none()
        );
        Mock::given(method("PUT"))
            .and(path_regex(r"/sendToDevice/m\.room\.encrypted/"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_delay(std::time::Duration::from_millis(300))
                    .set_body_json(json!({})),
            )
            .expect(2)
            .mount(server.server())
            .await;

        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            "@alice:example.org:ALICE".to_owned(),
            "@alice:example.org:ALICE".to_owned(),
            LEGACY_SLOT_ID,
        );
        let key = OutboundKey::generate(0, 100).unwrap();
        let bob_member = member("@bob:example.org", "BOB");
        let reached = distributor
            .send(&room, &key, std::slice::from_ref(&bob_member))
            .await;

        assert_eq!(reached, vec![bob_member]);
        let start = now_ms();
        assert!(matches!(
            distributor.roll(&room, &reached).await,
            Rolled::Rotated { .. }
        ));
        assert!(distributor.outbound.as_ref().unwrap().created_ts >= start + 250);
    }

    #[tokio::test]
    async fn a_matrix2_key_is_only_sent_to_a_device_its_owner_cross_signed() {
        for (mode, cross_signed, expected) in [
            (CallMode::Matrix2, false, 0),
            (CallMode::Matrix2, true, 1),
            (CallMode::Compatibility, false, 1),
        ] {
            let server = MatrixMockServer::new().await;
            server.mock_crypto_endpoints_preset().await;
            let (alice, bob) = (
                server
                    .client_builder_for_crypto_end_to_end(
                        user_id!("@alice:example.org"),
                        device_id!("ALICE"),
                    )
                    .build()
                    .await,
                server
                    .client_builder_for_crypto_end_to_end(
                        user_id!("@bob:example.org"),
                        device_id!("BOB"),
                    )
                    .build()
                    .await,
            );
            if cross_signed {
                bob.encryption()
                    .bootstrap_cross_signing(None)
                    .await
                    .unwrap();
            }
            server.exchange_e2ee_identities(&alice, &bob).await;
            let room = server
                .sync_joined_room(&alice, room_id!("!call:example.org"))
                .await;
            Mock::given(method("PUT"))
                .and(path_regex(r"/sendToDevice/m\.room\.encrypted/"))
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
                .expect(expected)
                .mount(server.server())
                .await;
            let mut distributor = KeyDistributor::new(
                owned_room_id!("!call:example.org"),
                owned_user_id!("@alice:example.org"),
                "ALICE".into(),
                "member".to_owned(),
                "identity".to_owned(),
                SLOT_ID,
            );

            let reached = distributor
                .send(
                    &room,
                    &OutboundKey::generate(0, 100).unwrap(),
                    &[CallMember {
                        mode,
                        ..member("@bob:example.org", "BOB")
                    }],
                )
                .await;

            assert_eq!(reached.len() as u64, expected, "{mode:?} {cross_signed}");
        }
    }

    async fn sends_to_a_newcomer(rotated_ago_ms: u64) -> usize {
        let server = MatrixMockServer::new().await;
        server.mock_crypto_endpoints_preset().await;
        let alice = server
            .client_builder_for_crypto_end_to_end(
                user_id!("@alice:example.org"),
                device_id!("ALICE"),
            )
            .build()
            .await;
        let bob = server
            .client_builder_for_crypto_end_to_end(user_id!("@bob:example.org"), device_id!("BOB"))
            .build()
            .await;
        server.mock_sync().ok_and_run(&bob, |_| {}).await;
        let room = server
            .sync_joined_room(&alice, room_id!("!call:example.org"))
            .await;
        Mock::given(method("PUT"))
            .and(path_regex(r"/sendToDevice/m\.room\.encrypted/"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .mount(server.server())
            .await;

        let me = member("@alice:example.org", "ALICE");
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            me.identity.clone(),
            me.identity.clone(),
            LEGACY_SLOT_ID,
        );
        let in_use = OutboundKey::generate(5, 0).unwrap();
        let rotated = OutboundKey::generate(15, now_ms() - rotated_ago_ms).unwrap();
        distributor.unconfirmed = vec![in_use.clone(), rotated.clone()];
        distributor.confirm_in_use(5);
        distributor.last_sent_ms = rotated.created_ts;
        distributor.outbound = Some(OutboundKey {
            shared_with: vec![me.clone()],
            ..rotated
        });

        let rolled = distributor
            .roll(&room, &[me, member("@bob:example.org", "BOB")])
            .await;

        assert!(matches!(rolled, Rolled::Shared));
        assert_eq!(distributor.in_use, Some(in_use));
        server
            .server()
            .received_requests()
            .await
            .unwrap()
            .iter()
            .filter(|request| {
                request
                    .url
                    .path()
                    .contains("/sendToDevice/m.room.encrypted/")
            })
            .count()
    }

    #[tokio::test]
    async fn a_newcomer_also_gets_the_key_still_in_use_after_unconfirmed_rotations() {
        assert_eq!(sends_to_a_newcomer(USE_KEY_OVERDUE_MS).await, 2);
    }

    #[tokio::test]
    async fn a_newcomer_does_not_get_the_key_a_rotation_is_about_to_replace() {
        assert_eq!(sends_to_a_newcomer(0).await, 1);
    }

    #[test]
    fn confirming_the_newest_key_stops_sharing_older_ones() {
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            "@alice:example.org:ALICE".to_owned(),
            "@alice:example.org:ALICE".to_owned(),
            LEGACY_SLOT_ID,
        );
        let newest = OutboundKey::generate(7, 0).unwrap();
        distributor.unconfirmed = vec![
            OutboundKey::generate(5, 0).unwrap(),
            OutboundKey::generate(6, 0).unwrap(),
            newest.clone(),
        ];
        distributor.outbound = Some(newest.clone());

        distributor.confirm_in_use(7);

        assert_eq!(distributor.unconfirmed, Vec::new());
        assert_eq!(distributor.in_use, Some(newest));
        assert!(distributor.superseded_in_use().is_none());
    }

    #[test]
    fn a_member_with_an_unknown_device_is_queried_once_per_interval() {
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            "@alice:example.org:ALICE".to_owned(),
            "@alice:example.org:ALICE".to_owned(),
            LEGACY_SLOT_ID,
        );
        let bob = owned_user_id!("@bob:example.org");

        assert!(distributor.device_query_due(&bob, 1_000));
        assert!(!distributor.device_query_due(&bob, 1_000 + RESHARE_INTERVAL_MS - 1));
        assert!(distributor.device_query_due(&owned_user_id!("@carol:example.org"), 2_000));
        assert!(distributor.device_query_due(&bob, 1_000 + RESHARE_INTERVAL_MS));
    }

    #[tokio::test]
    async fn a_leave_right_after_a_rotation_is_rotated_once_the_key_is_in_use() {
        let server = MatrixMockServer::new().await;
        let alice = server
            .client_builder_for_crypto_end_to_end(
                user_id!("@alice:example.org"),
                device_id!("ALICE"),
            )
            .build()
            .await;
        let room = server
            .sync_joined_room(&alice, room_id!("!call:example.org"))
            .await;
        let me = member("@alice:example.org", "ALICE");
        let leaver = member("@bob:example.org", "BOB");
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            me.identity.clone(),
            me.identity.clone(),
            LEGACY_SLOT_ID,
        );
        distributor.outbound = Some(OutboundKey {
            shared_with: vec![me.clone(), leaver],
            ..OutboundKey::generate(4, now_ms()).unwrap()
        });

        let rolled = distributor.roll(&room, std::slice::from_ref(&me)).await;

        assert!(matches!(rolled, Rolled::Deferred { wait_ms } if wait_ms > 0));
        assert_eq!(distributor.outbound.as_ref().unwrap().index, 4);

        distributor.outbound.as_mut().unwrap().created_ts = 0;
        let rolled = distributor.roll(&room, std::slice::from_ref(&me)).await;

        assert!(matches!(
            rolled,
            Rolled::Rotated { announcement, first: false } if announcement.index == 5
        ));
    }

    #[tokio::test]
    async fn a_member_that_cannot_be_reached_does_not_stop_the_others_getting_the_key_again() {
        let server = MatrixMockServer::new().await;
        let alice = server
            .client_builder_for_crypto_end_to_end(
                user_id!("@alice:example.org"),
                device_id!("ALICE"),
            )
            .build()
            .await;
        let room = server
            .sync_joined_room(&alice, room_id!("!call:example.org"))
            .await;
        let me = member("@alice:example.org", "ALICE");
        let unreachable = member("@bob:example.org", "BOB");
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            me.identity.clone(),
            me.identity.clone(),
            LEGACY_SLOT_ID,
        );
        distributor.outbound = Some(OutboundKey {
            shared_with: vec![me.clone()],
            failed: vec![unreachable.clone()],
            ..OutboundKey::generate(2, now_ms()).unwrap()
        });
        let sent = now_ms() - RESHARE_INTERVAL_MS / 2;
        distributor.last_sent_ms = sent;
        let members = [me, unreachable];

        let rolled = distributor.roll(&room, &members).await;
        assert!(matches!(rolled, Rolled::Nothing));
        assert_eq!(distributor.last_sent_ms, sent);

        distributor.last_sent_ms = now_ms() - RESHARE_INTERVAL_MS;
        let rolled = distributor.roll(&room, &members).await;
        assert!(matches!(rolled, Rolled::Reshared));
    }

    #[tokio::test]
    async fn an_unchanged_roster_is_sent_the_key_again_once_in_a_while() {
        let server = MatrixMockServer::new().await;
        let alice = server
            .client_builder_for_crypto_end_to_end(
                user_id!("@alice:example.org"),
                device_id!("ALICE"),
            )
            .build()
            .await;
        let room = server
            .sync_joined_room(&alice, room_id!("!call:example.org"))
            .await;
        let me = member("@alice:example.org", "ALICE");
        let mut distributor = KeyDistributor::new(
            owned_room_id!("!call:example.org"),
            owned_user_id!("@alice:example.org"),
            "ALICE".into(),
            me.identity.clone(),
            me.identity.clone(),
            LEGACY_SLOT_ID,
        );
        distributor.outbound = Some(OutboundKey {
            shared_with: vec![me.clone()],
            ..OutboundKey::generate(2, now_ms()).unwrap()
        });
        distributor.last_sent_ms = now_ms();

        let rolled = distributor.roll(&room, std::slice::from_ref(&me)).await;
        assert!(matches!(rolled, Rolled::Nothing));

        distributor.last_sent_ms = now_ms() - RESHARE_INTERVAL_MS;
        let rolled = distributor.roll(&room, std::slice::from_ref(&me)).await;
        assert!(matches!(rolled, Rolled::Reshared));
        assert_eq!(distributor.outbound.as_ref().unwrap().shared_with.len(), 1);

        let rolled = distributor.roll(&room, std::slice::from_ref(&me)).await;
        assert!(matches!(rolled, Rolled::Nothing));
    }
}
