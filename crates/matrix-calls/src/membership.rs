use base64::Engine as _;
use base64::engine::general_purpose::STANDARD_NO_PAD;
use std::collections::HashMap;

use crate::slot::{LEGACY_SLOT_ID, SLOT_ID};
use matrix_sdk::Room;
use matrix_sdk::ruma::events::call::member::{
    ActiveFocus, Application, CallMemberEventContent, CallMemberStateKey, CallScope, Focus,
    MembershipData,
};
use matrix_sdk::ruma::events::room::power_levels::RoomPowerLevels;
use matrix_sdk::ruma::{
    DeviceId, OwnedDeviceId, OwnedEventId, OwnedServerName, OwnedUserId, ServerName, UserId,
};
use serde::{Deserialize, Deserializer};
use serde_with::{DefaultOnError, serde_as};
use sha2::{Digest as _, Sha256};

use crate::CallMode;

pub const MEMBER_EVENT_TYPE: &str = "m.rtc.member";
pub const SCREEN_SHARING_FIELD: &str = "org.sable.screen_sharing";
pub const DEAFENED_FIELD: &str = "org.sable.deafened";

/// Keeps a `null` field apart from a missing one.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StickyMember {
    pub user_id: OwnedUserId,
    pub device_id: Option<OwnedDeviceId>,
    pub member_id: String,
    pub slot: &'static str,
    pub identity: String,
    pub foci: Vec<String>,
    pub screen_sharing: bool,
    pub deafened: bool,
    pub focus_servers: HashMap<String, OwnedServerName>,
    uses_jwt_service: bool,
}

#[derive(Default)]
pub struct StickyMemberships {
    entries: HashMap<(OwnedUserId, String), StickyEntry>,
    redacted: HashMap<String, u64>,
}

struct StickyEntry {
    member: Option<StickyMember>,
    expires_at_ms: u64,
    event_id: String,
    order_expires_at_ms: u64,
    created_ts: u64,
    joined_ts: u64,
}

#[derive(Debug, Deserialize)]
struct StickyEvent {
    #[serde(rename = "type")]
    kind: String,
    sender: OwnedUserId,
    content: StickyContent,
}

#[derive(Debug, Deserialize)]
struct StickyContent {
    slot_id: String,
    application: StickyApplication,
    member: StickyMemberRef,
    #[serde(default)]
    transports: StickyTransports,
    #[serde(default, rename = "org.sable.screen_sharing")]
    screen_sharing: bool,
    #[serde(default, rename = "org.sable.deafened")]
    deafened: bool,
}

#[derive(Debug, Deserialize)]
struct StickyApplication {
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Debug, Deserialize)]
struct StickyMemberRef {
    id: String,
    membership: String,
    #[serde(default)]
    device_id: Option<OwnedDeviceId>,
}

#[derive(Debug, Default, Deserialize)]
struct StickyTransports {
    #[serde(default)]
    published: Vec<StickyTransport>,
}

#[derive(Debug, Deserialize)]
struct StickyTransport {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    server_name: Option<OwnedServerName>,
    #[serde(default)]
    livekit_service_url: Option<String>,
}

#[must_use]
pub fn sticky_member(value: &serde_json::Value) -> Option<StickyMember> {
    let event = StickyEvent::deserialize(value).ok()?;
    let member = event.content.member;
    let slot = [SLOT_ID, LEGACY_SLOT_ID]
        .into_iter()
        .find(|slot| *slot == event.content.slot_id)?;
    if event.kind != MEMBER_EVENT_TYPE
        || event.content.application.kind != "m.call"
        || member.membership != "join"
        || member.id.is_empty()
    {
        return None;
    }
    let element = slot == LEGACY_SLOT_ID;
    let mut foci = Vec::new();
    let mut focus_servers = HashMap::new();
    let mut uses_jwt_service = false;
    for transport in event.content.transports.published {
        if transport.kind != "m.livekit" && !(element && transport.kind == "livekit") {
            continue;
        }
        let service = transport
            .livekit_service_url
            .filter(|url| element && !url.is_empty());
        uses_jwt_service |= service.is_some();
        let Some(url) = transport.url.filter(|url| is_sfu_url(url)) else {
            foci.extend(service);
            continue;
        };
        focus_servers.insert(
            url.clone(),
            transport
                .server_name
                .unwrap_or_else(|| event.sender.server_name().to_owned()),
        );
        foci.push(url);
    }
    Some(StickyMember {
        identity: hashed_identity(&event.sender, &member.id),
        user_id: event.sender,
        device_id: member.device_id.filter(|_| element),
        member_id: member.id,
        slot,
        foci,
        screen_sharing: event.content.screen_sharing,
        deafened: event.content.deafened,
        focus_servers,
        uses_jwt_service,
    })
}

/// A focus is either an SFU's WebSocket URL (MSC4195) or a JWT service's HTTP URL.
pub(crate) fn is_sfu_url(focus: &str) -> bool {
    url::Url::parse(focus).is_ok_and(|url| url.scheme() == "wss")
}

pub(crate) fn backend_identity(
    user_id: &UserId,
    device_id: &DeviceId,
    member_id: &str,
    focus: &str,
) -> String {
    if is_sfu_url(focus) {
        hashed_identity(user_id, member_id)
    } else {
        super::sfu::livekit_identity(user_id, device_id)
    }
}

pub(crate) fn hashed_identity(user_id: &UserId, member_id: &str) -> String {
    hashed_id(&[user_id.as_str(), member_id])
}

pub(crate) fn hashed_id(parts: &[&str]) -> String {
    let source = serde_json::Value::from(parts).to_string();
    STANDARD_NO_PAD.encode(Sha256::digest(source.as_bytes()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallMember {
    pub user_id: OwnedUserId,
    pub device_id: Option<OwnedDeviceId>,
    pub member_id: Option<String>,
    pub event_id: Option<OwnedEventId>,
    pub identity: String,
    pub alternate_identity: Option<String>,
    pub mode: CallMode,
    pub slot: &'static str,
    pub created_ts: u64,
    pub joined_ts: u64,
    pub expires_at_ms: Option<u64>,
    pub foci: Vec<String>,
    pub screen_sharing: bool,
    pub deafened: bool,
    pub focus_servers: HashMap<String, OwnedServerName>,
}

impl CallMember {
    #[must_use]
    pub fn is_own(&self, user_id: &UserId, device_id: &DeviceId) -> bool {
        self.user_id == user_id && self.device_id.as_deref() == Some(device_id)
    }

    #[expect(
        clippy::expect_used,
        reason = "The local member has the logged-in device ID"
    )]
    /// The device of this client's own membership.
    ///
    /// # Panics
    ///
    /// When the membership names no device, which only happens for other members.
    #[must_use]
    pub fn own_device_id(&self) -> &DeviceId {
        self.device_id
            .as_deref()
            .expect("own call member has a device ID")
    }

    pub(crate) fn same_generation(&self, other: &Self) -> bool {
        self.user_id == other.user_id
            && self.device_id == other.device_id
            && match (&self.member_id, &other.member_id) {
                (Some(left), Some(right)) => {
                    left == right
                        && match (self.mode, other.mode) {
                            (CallMode::Matrix2, CallMode::Matrix2) => true,
                            (CallMode::Matrix2, _) | (_, CallMode::Matrix2) => false,
                            _ => self.created_ts == other.created_ts,
                        }
                }
                (None, None) => self.created_ts == other.created_ts,
                _ => false,
            }
    }
}

pub async fn active_members(room: &Room) -> Vec<CallMember> {
    let Ok(events) = room
        .get_state_events_static::<CallMemberEventContent>()
        .await
    else {
        return Vec::new();
    };

    let mut members = Vec::new();
    for raw in events {
        let matrix_sdk::deserialized_responses::RawSyncOrStrippedState::Sync(raw) = raw else {
            continue;
        };
        let Ok(mut value) = raw.deserialize_as::<serde_json::Value>() else {
            continue;
        };
        let event_id = event_id_of(&value);
        let membership_id = value
            .get("content")
            .and_then(|content| content.get("membershipID"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let screen_sharing = content_flag(&value, SCREEN_SHARING_FIELD);
        let deafened = content_flag(&value, DEAFENED_FIELD);
        alias_foci(&mut value, room.room_id().as_str());
        let Ok(event) =
            serde_json::from_value::<ruma::events::SyncStateEvent<CallMemberEventContent>>(value)
        else {
            continue;
        };
        let Some(event) = event.as_original() else {
            continue;
        };

        if event.sender != event.state_key.user_id() {
            continue;
        }
        let origin_server_ts = event.origin_server_ts;
        for membership in event.content.active_memberships(Some(origin_server_ts)) {
            let Application::Call(application) = membership.application() else {
                continue;
            };
            if !application.call_id.is_empty() || application.scope != CallScope::Room {
                continue;
            }
            let ActiveFocus::Livekit(focus) = membership.focus_active() else {
                continue;
            };
            let mode = match focus.focus_selection.as_str() {
                "oldest_membership" | "multi_sfu" => CallMode::Compatibility,
                _ => continue,
            };
            let created_ts = membership
                .created_ts()
                .unwrap_or(origin_server_ts)
                .get()
                .into();
            let user_id = event.state_key.user_id();
            let member_id = match membership {
                MembershipData::Legacy(data) => data.membership_id.clone(),
                MembershipData::Session(_) => membership_id
                    .clone()
                    .unwrap_or_else(|| format!("{user_id}:{}", membership.device_id())),
                _ => format!("{user_id}:{}", membership.device_id()),
            };
            let (foci, focus_servers) =
                livekit_foci(membership.foci_preferred(), user_id.server_name());
            let alternate_identity = has_both_endpoints(membership.foci_preferred())
                .then(|| hashed_identity(user_id, &member_id));
            members.push(CallMember {
                user_id: user_id.to_owned(),
                device_id: Some(membership.device_id().to_owned()),
                identity: backend_identity(
                    user_id,
                    membership.device_id(),
                    &member_id,
                    foci.first().map_or("", String::as_str),
                ),
                alternate_identity,
                member_id: Some(member_id),
                event_id: event_id.clone(),
                mode,
                slot: LEGACY_SLOT_ID,
                created_ts,
                joined_ts: created_ts,
                expires_at_ms: membership
                    .expires_ts(Some(origin_server_ts))
                    .map(|expires| expires.get().into()),
                foci,
                screen_sharing,
                deafened,
                focus_servers,
            });
        }
    }
    members
}

fn content_flag(event: &serde_json::Value, field: &str) -> bool {
    event
        .get("content")
        .and_then(|content| content.get(field))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
}

fn event_id_of(event: &serde_json::Value) -> Option<OwnedEventId> {
    event.get("event_id")?.as_str()?.parse().ok()
}

fn sticky_timing(
    sticky: Option<StickyField>,
    unsigned: Option<StickyUnsignedIn>,
    created_ts: u64,
    now_ms: u64,
) -> Option<(u64, u64)> {
    let duration = sticky.and_then(|sticky| sticky.0?.duration_ms)?;
    let order_expires_at_ms = created_ts.saturating_add(duration);
    let duration = duration.min(3_600_000);
    let expires_at_ms = unsigned
        .and_then(|unsigned| unsigned.msc4354_ttl_ms.or(unsigned.ttl_ms)?.0)
        .map_or_else(
            || now_ms.min(created_ts).saturating_add(duration),
            |ttl| now_ms.saturating_add(ttl.min(duration)),
        );
    if duration == 0 || expires_at_ms <= now_ms {
        return None;
    }
    Some((order_expires_at_ms, expires_at_ms))
}

#[serde_with::apply(Option => #[serde_as(deserialize_as = "DefaultOnError")] #[serde(default)])]
#[serde_with::serde_as]
#[derive(Deserialize)]
struct StickyEventIn {
    #[serde(rename = "type")]
    kind: Option<String>,
    content: Option<StickyContentIn>,
    sender: Option<OwnedUserId>,
    event_id: Option<String>,
    origin_server_ts: Option<u64>,
    #[serde_with(skip_apply)]
    #[serde(default, deserialize_with = "present")]
    msc4354_sticky: Option<StickyField>,
    #[serde_with(skip_apply)]
    #[serde(default, deserialize_with = "present")]
    sticky: Option<StickyField>,
    unsigned: Option<StickyUnsignedIn>,
}

#[serde_with::apply(Option => #[serde_as(deserialize_as = "DefaultOnError")] #[serde(default)])]
#[serde_with::serde_as]
#[derive(Deserialize)]
struct StickyContentIn {
    sticky_key: Option<String>,
    msc4354_sticky_key: Option<String>,
}

#[serde_as]
#[derive(Deserialize)]
struct StickyDurationIn {
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    duration_ms: Option<u64>,
}

/// Present even when wrong-typed, so an `.or()` fallback only fires for a missing field.
#[serde_as]
#[derive(Deserialize)]
struct StickyField(#[serde_as(deserialize_as = "DefaultOnError")] Option<StickyDurationIn>);

#[serde_as]
#[derive(Deserialize)]
struct TtlField(#[serde_as(deserialize_as = "DefaultOnError")] Option<u64>);

#[serde_as]
#[derive(Deserialize)]
struct StickyUnsignedIn {
    #[serde(
        default,
        rename = "msc4354_sticky_duration_ttl_ms",
        deserialize_with = "present"
    )]
    msc4354_ttl_ms: Option<TtlField>,
    #[serde(
        default,
        rename = "sticky_duration_ttl_ms",
        alias = "sticky_duration_remaining_ms",
        deserialize_with = "present"
    )]
    ttl_ms: Option<TtlField>,
}

impl StickyMemberships {
    pub fn redact(&mut self, event_id: &str, now_ms: u64) {
        self.redacted.retain(|_, expires| *expires > now_ms);
        self.redacted
            .insert(event_id.to_owned(), now_ms.saturating_add(3_600_000));
        for entry in self.entries.values_mut() {
            if entry.event_id == event_id {
                entry.member = None;
            }
        }
    }

    pub fn apply_encrypted(
        &mut self,
        value: &serde_json::Value,
        device: Option<&DeviceId>,
        now_ms: u64,
    ) -> bool {
        self.apply_from(value, now_ms, |member, previous| {
            if previous
                .and_then(|previous| previous.device_id.as_deref())
                .is_some_and(|previous| Some(previous) != device)
            {
                return None;
            }
            Some(device.zip(member).map(|(device, member)| StickyMember {
                device_id: Some(device.to_owned()),
                ..member
            }))
        })
    }

    pub fn apply(&mut self, value: &serde_json::Value, now_ms: u64) -> bool {
        self.apply_from(value, now_ms, |member, _| Some(member))
    }

    fn apply_from(
        &mut self,
        value: &serde_json::Value,
        now_ms: u64,
        accept: impl FnOnce(Option<StickyMember>, Option<&StickyMember>) -> Option<Option<StickyMember>>,
    ) -> bool {
        self.entries.retain(|_, entry| entry.expires_at_ms > now_ms);
        self.redacted.retain(|_, expires| *expires > now_ms);
        let Ok(event) = StickyEventIn::deserialize(value) else {
            return false;
        };
        if event.kind.as_deref() != Some(MEMBER_EVENT_TYPE) {
            return false;
        }
        let Some(content) = event.content else {
            return false;
        };
        let (stable_key, unstable_key) = (content.sticky_key, content.msc4354_sticky_key);
        if stable_key.is_some() && unstable_key.is_some() && stable_key != unstable_key {
            return false;
        }
        let Some(key) = stable_key.or(unstable_key).filter(|key| !key.is_empty()) else {
            return false;
        };
        let Some(sender) = event.sender else {
            return false;
        };
        let Some(event_id) = event.event_id.filter(|id| !id.is_empty()) else {
            return false;
        };
        if self.redacted.contains_key(&event_id) {
            return false;
        }
        let Some(created_ts) = event.origin_server_ts else {
            return false;
        };
        let Some((order_expires_at_ms, expires_at_ms)) = sticky_timing(
            event.msc4354_sticky.or(event.sticky),
            event.unsigned,
            created_ts,
            now_ms,
        ) else {
            return false;
        };
        let member = sticky_member(value).filter(|member| member.member_id == key);
        let entry_key = (sender, key);
        let old = self.entries.get(&entry_key);
        if old.is_some_and(|old| {
            (order_expires_at_ms, &event_id) <= (old.order_expires_at_ms, &old.event_id)
        }) {
            return false;
        }
        let previous = old.and_then(|old| old.member.as_ref());
        let Some(member) = accept(member, previous) else {
            return false;
        };
        let renews = member.is_some()
            && previous.map(|previous| &previous.device_id)
                == member.as_ref().map(|member| &member.device_id);
        let joined_ts = old
            .filter(|_| renews)
            .map_or(created_ts, |old| old.joined_ts);
        self.entries.insert(
            entry_key,
            StickyEntry {
                member,
                expires_at_ms,
                event_id,
                order_expires_at_ms,
                created_ts,
                joined_ts,
            },
        );
        true
    }

    #[must_use]
    pub fn members(&self, now_ms: u64) -> Vec<CallMember> {
        self.entries
            .values()
            .filter(|entry| entry.expires_at_ms > now_ms)
            .filter_map(|entry| {
                entry.member.as_ref().map(|member| CallMember {
                    alternate_identity: member
                        .device_id
                        .as_ref()
                        .filter(|_| member.uses_jwt_service)
                        .map(|device| super::sfu::livekit_identity(&member.user_id, device)),
                    user_id: member.user_id.clone(),
                    device_id: member.device_id.clone(),
                    member_id: Some(member.member_id.clone()),
                    event_id: entry.event_id.parse().ok(),
                    identity: member.identity.clone(),
                    mode: CallMode::Matrix2,
                    slot: member.slot,
                    created_ts: entry.created_ts,
                    joined_ts: entry.joined_ts,
                    expires_at_ms: Some(entry.expires_at_ms),
                    foci: member.foci.clone(),
                    screen_sharing: member.screen_sharing,
                    deafened: member.deafened,
                    focus_servers: member.focus_servers.clone(),
                })
            })
            .collect()
    }
}

fn alias_foci(event: &mut serde_json::Value, room_id: &str) {
    let Some(foci) = event
        .get_mut("content")
        .and_then(|content| content.get_mut("foci_preferred"))
        .and_then(serde_json::Value::as_array_mut)
    else {
        return;
    };
    for focus in foci.iter_mut().filter_map(serde_json::Value::as_object_mut) {
        if focus.get("type").and_then(serde_json::Value::as_str) == Some("livekit")
            && !focus.contains_key("livekit_alias")
        {
            focus.insert("livekit_alias".to_owned(), room_id.into());
        }
    }
}

#[expect(
    deprecated,
    reason = "calls still get their token from the JWT service of the earlier MSC4195"
)]
fn livekit_foci(
    foci: &[Focus],
    sender_server: &ServerName,
) -> (Vec<String>, HashMap<String, OwnedServerName>) {
    let mut urls = Vec::new();
    let mut servers = HashMap::new();
    for focus in foci {
        let (Focus::Livekit(livekit) | Focus::LegacyLivekit(livekit)) = focus else {
            continue;
        };
        if let Some(service) = livekit.service_url.as_ref().filter(|url| !url.is_empty()) {
            urls.push(service.clone());
        } else if let Some(url) = livekit.url.as_ref().filter(|url| is_sfu_url(url)) {
            servers.insert(
                url.clone(),
                livekit
                    .server_name
                    .clone()
                    .unwrap_or_else(|| sender_server.to_owned()),
            );
            urls.push(url.clone());
        }
    }
    (urls, servers)
}

#[expect(
    deprecated,
    reason = "legacy calls still get their token from the JWT service of the earlier MSC4195"
)]
fn has_both_endpoints(foci: &[Focus]) -> bool {
    foci.iter()
        .find_map(|focus| match focus {
            Focus::Livekit(livekit) | Focus::LegacyLivekit(livekit) => Some(livekit),
            _ => None,
        })
        .is_some_and(|livekit| {
            livekit
                .service_url
                .as_ref()
                .is_some_and(|url| !url.is_empty())
                && livekit.url.as_ref().is_some_and(|url| is_sfu_url(url))
        })
}

/// SFU URLs are left out: we publish on our own homeserver's, found through discovery.
pub(crate) fn advertised_service_urls(members: &[CallMember]) -> Vec<String> {
    let mut urls: Vec<String> = Vec::new();
    for url in members
        .iter()
        .flat_map(|member| &member.foci)
        .filter(|url| !is_sfu_url(url))
    {
        if !urls.contains(url) {
            urls.push(url.clone());
        }
    }
    urls
}

const APPLICATION_SUFFIX: &str = "m.call";

#[must_use]
pub fn can_send_member(room: &Room, levels: &RoomPowerLevels) -> bool {
    let member_type = if room.encryption_state().is_encrypted() {
        "m.room.encrypted"
    } else {
        MEMBER_EVENT_TYPE
    };
    levels.user_can_send_message(room.own_user_id(), member_type.into())
}

pub(crate) fn membership_state_key(
    user_id: &UserId,
    device_id: &DeviceId,
    room_version: &str,
) -> CallMemberStateKey {
    let namespaced_keys = room_version == "org.matrix.msc3757"
        || room_version.starts_with("org.matrix.msc3757.")
        || room_version == "org.matrix.msc3779"
        || room_version.starts_with("org.matrix.msc3779.");
    CallMemberStateKey::new(
        user_id.to_owned(),
        Some(format!("{device_id}_{APPLICATION_SUFFIX}")),
        !namespaced_keys,
    )
}

pub(crate) fn left_membership() -> CallMemberEventContent {
    CallMemberEventContent::new_empty(None)
}

#[cfg(test)]
#[path = "membership_tests.rs"]
mod tests;
