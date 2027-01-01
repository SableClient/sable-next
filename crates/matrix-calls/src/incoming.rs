#![expect(
    clippy::indexing_slicing,
    reason = "serde_json::Value indexing returns Null for missing keys"
)]

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState;
use matrix_sdk::event_handler::EventHandlerDropGuard;
use matrix_sdk::ruma::OwnedUserId;
use matrix_sdk::ruma::events::{AnySyncMessageLikeEvent, AnySyncStateEvent, TimelineEventType};
use matrix_sdk::ruma::push::Action;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::{Client, Room};
use matrix_sdk_base::sticky::{StickyEventsUpdate, StickyKey};
use serde_json::Value;
use tokio::sync::broadcast::{
    Receiver,
    error::{RecvError, TryRecvError},
};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio_stream::{StreamExt as _, StreamMap};
use web_time::Instant;

use crate::invite_content::{self, Invitations, Invite};
use crate::membership::MEMBER_EVENT_TYPE;
use crate::slot::{SLOT_TYPES, SlotState, slot_state, slot_types};
use crate::{invites, notify, room_slot, sticky};

type Event = (Room, Value, Instant);

#[derive(Debug)]
pub struct IncomingCall {
    pub room: Room,
    pub invite_id: String,
    pub sender: OwnedUserId,
    /// As the sender chose it.
    pub sender_name: Option<String>,
    pub ring: bool,
    pub has_video: bool,
    pub expires_at_ms: u64,
}

#[derive(Debug)]
pub enum InviteEvent {
    Incoming(IncomingCall),
    /// The call of this invitation was answered elsewhere, declined, withdrawn or has lapsed.
    Ended(String),
}

#[cfg(not(target_family = "wasm"))]
pub type Report<'a> = dyn Fn(InviteEvent) + Send + Sync + 'a;
#[cfg(target_family = "wasm")]
pub type Report<'a> = dyn Fn(InviteEvent) + 'a;

#[derive(Debug)]
pub struct ValidatedInvite {
    pub ring: bool,
    pub has_video: bool,
    pub expires_at_ms: u64,
}

const MAX_ALLOWED: usize = 1_000;

struct WatchedRoom {
    invitations: Invitations,
    sticky: Receiver<StickyEventsUpdate>,
    slot_checked: HashMap<String, Instant>,
    closed_slots: HashSet<String>,
    withdrawn: HashSet<String>,
    /// Whether each sender may notify the room, until power levels change.
    allowed: HashMap<OwnedUserId, bool>,
    members_read: bool,
}

impl WatchedRoom {
    fn new(room: &Room) -> Self {
        Self {
            invitations: Invitations::default(),
            sticky: room.sticky_events().subscribe(),
            slot_checked: HashMap::new(),
            closed_slots: HashSet::new(),
            withdrawn: HashSet::new(),
            allowed: HashMap::new(),
            members_read: false,
        }
    }

    async fn allowed(&mut self, room: &Room, event: &Value) -> bool {
        let Some(sender) = event["sender"]
            .as_str()
            .and_then(|sender| OwnedUserId::try_from(sender).ok())
        else {
            return false;
        };
        if let Some(allowed) = self.allowed.get(&sender) {
            return *allowed;
        }
        let allowed = room
            .power_levels_or_default()
            .await
            .user_can_trigger_room_notification(&sender);
        if self.allowed.len() < MAX_ALLOWED {
            self.allowed.insert(sender, allowed);
        }
        allowed
    }

    fn set_slot(&mut self, slot: &str, content: &Value, encrypted: bool, received: Instant) {
        self.invitations.slots.insert(
            slot.to_owned(),
            slot_state(slot, content, encrypted) == SlotState::Open,
        );
        match content["status"].as_str() {
            Some("closed") => {
                self.closed_slots.insert(slot.to_owned());
            }
            Some("open") => {
                self.closed_slots.remove(slot);
            }
            _ => {}
        }
        self.slot_checked.insert(slot.to_owned(), received);
    }

    async fn observe_state(&mut self, room: &Room, event: &Value, received: Instant) {
        if let Some(slot) = event["state_key"].as_str()
            && slot_types(slot).contains(&event["type"].as_str().unwrap_or_default())
        {
            if self
                .slot_checked
                .get(slot)
                .is_some_and(|checked| received < *checked)
            {
                return;
            }
            let encrypted = room_slot::may_be_encrypted(room).await;
            self.set_slot(slot, &event["content"], encrypted, received);
        }
    }

    fn reconcile_sticky(&mut self, values: &[Value], now: u64) {
        let mut lagged = false;
        loop {
            match self.sticky.try_recv() {
                Ok(update) => {
                    for removal in update.removed {
                        if !values.iter().any(|value| matches_key(value, &removal.key)) {
                            self.remove_sticky_key(&removal.key, now);
                        }
                    }
                }
                Err(TryRecvError::Lagged(_)) => lagged = true,
                Err(TryRecvError::Empty | TryRecvError::Closed) => break,
            }
        }
        if lagged {
            let ids = values
                .iter()
                .filter_map(|value| value["event_id"].as_str().map(str::to_owned))
                .collect();
            self.invitations.reconcile_snapshot(&ids, now);
        }
    }

    fn remove_sticky_key(&mut self, key: &StickyKey, now: u64) {
        for kind in [
            "m.rtc.invite",
            notify::NOTIFICATION_EVENT_TYPE,
            "m.rtc.decline",
            notify::DECLINE_EVENT_TYPE,
            MEMBER_EVENT_TYPE,
        ] {
            if TimelineEventType::from(kind) == key.event_type {
                self.invitations
                    .remove_key(key.sender.as_str(), kind, &key.sticky_key, now);
            }
        }
    }
}

fn matches_key(event: &Value, key: &StickyKey) -> bool {
    event["sender"].as_str() == Some(key.sender.as_str())
        && event["type"]
            .as_str()
            .is_some_and(|kind| TimelineEventType::from(kind) == key.event_type)
        && event["content"]
            .get("sticky_key")
            .or_else(|| event["content"].get("msc4354_sticky_key"))
            .and_then(Value::as_str)
            == Some(key.sticky_key.as_str())
}

async fn enqueue<T>(send: &UnboundedSender<Event>, room: Room, raw: &Raw<T>) {
    let relevant = notify::is_call_event_type(raw)
        || notify::is_call_membership_event_type(raw)
        || raw
            .get_field::<String>("type")
            .ok()
            .flatten()
            .is_some_and(|kind| {
                kind == "m.room.redaction"
                    || kind == "m.room.power_levels"
                    || SLOT_TYPES.contains(&kind.as_str())
            });
    if relevant
        && let Ok(value) = serde_json::from_str(raw.json().get())
        && let Some(value) = invite_event(&room, &value).await
    {
        let _ = send.send((room, value, Instant::now()));
    }
}

/// Finds the calls the user is invited to, in every joined room.
pub struct InviteWatcher {
    client: Client,
    receive: UnboundedReceiver<Event>,
    watcher: Watcher,
    _handlers: [EventHandlerDropGuard; 2],
}

impl InviteWatcher {
    #[must_use]
    pub fn new(client: &Client) -> Self {
        let (send, receive) = unbounded_channel();
        let messages = send.clone();
        let messages =
            client.add_event_handler(move |raw: Raw<AnySyncMessageLikeEvent>, room: Room| {
                let send = messages.clone();
                async move {
                    enqueue(&send, room, &raw).await;
                }
            });
        let states = client.add_event_handler(move |raw: Raw<AnySyncStateEvent>, room: Room| {
            let send = send.clone();
            async move {
                enqueue(&send, room, &raw).await;
            }
        });
        Self {
            client: client.clone(),
            receive,
            watcher: Watcher::default(),
            _handlers: [messages, states].map(|handle| client.event_handler_drop_guard(handle)),
        }
    }

    /// Reports what it finds until the client is gone. It may be dropped and called again, and
    /// then goes on where it stopped.
    ///
    /// Steps on events and room updates, and while an invitation is live until it lapses, so an
    /// idle account never wakes.
    pub async fn run(&mut self, report: &Report<'_>) {
        let mut updates = self.client.subscribe_to_all_room_updates();
        // A sync that only carries sticky events changes no room, so each joined room is listened to.
        let mut sticky_updates = StreamMap::new();
        sticky::listen_to_joined(&mut sticky_updates, &self.client);
        // Every joined room, once: sticky events may have arrived while nothing was listening.
        self.watcher.step(report, &self.client, None).await;
        loop {
            let wake = self.watcher.next_wake(crate::now_ms());
            let mut touched = HashSet::new();
            let mut all = false;
            tokio::select! {
                event = self.receive.recv() => {
                    let Some((room, value, received)) = event else { break; };
                    self.watcher.observe(&room, &value, received).await;
                    touched.insert(room.room_id().to_owned());
                }
                update = updates.recv() => {
                    match update {
                        Ok(update) => touched.extend(update.iter_all_room_ids().cloned()),
                        Err(RecvError::Lagged(_)) => all = true,
                        Err(RecvError::Closed) => break,
                    }
                    sticky::listen_to_joined(&mut sticky_updates, &self.client);
                }
                Some((room_id, _)) = sticky_updates.next(), if !sticky_updates.is_empty() => {
                    touched.insert(room_id);
                }
                () = async {
                    match wake {
                        Some(wake) => matrix_sdk::sleep::sleep(wake).await,
                        None => std::future::pending().await,
                    }
                } => {}
            }
            self.watcher
                .step(report, &self.client, (!all).then_some(&touched))
                .await;
        }
    }
}

/// Reads stored call state only for rooms that changed since the last step.
#[derive(Default)]
struct Watcher {
    rooms: HashMap<ruma::OwnedRoomId, WatchedRoom>,
    /// When the last step ran: an invitation live then may have lapsed since.
    stepped: u64,
}

impl Watcher {
    async fn observe(&mut self, room: &Room, value: &Value, received: Instant) {
        if value["type"] == "m.room.power_levels" {
            if let Some(watched) = self.rooms.get_mut(room.room_id()) {
                watched.allowed.clear();
            }
            return;
        }
        let watched = self
            .rooms
            .entry(room.room_id().to_owned())
            .or_insert_with(|| WatchedRoom::new(room));
        watched.observe_state(room, value, received).await;
        let allowed = watched.allowed(room, value).await;
        watched.invitations.apply(value, crate::now_ms(), allowed);
    }

    /// How long until a live invitation next needs a look: it is retried, its slot rechecked and
    /// its end announced once a second, and nothing is due while none is live.
    fn next_wake(&self, now: u64) -> Option<Duration> {
        let expiry = self
            .rooms
            .values()
            .filter_map(|watched| watched.invitations.next_expiry(now))
            .min()?;
        Some(Duration::from_millis(
            expiry.saturating_sub(now).clamp(1, 1_000),
        ))
    }

    /// Reads `rooms`, or every joined room when `None`, plus those with a live invitation.
    #[tracing::instrument(skip_all, target = "matrix_calls::tasks", name = "calls.invite.step")]
    async fn step(
        &mut self,
        report: &Report<'_>,
        client: &Client,
        changed: Option<&HashSet<ruma::OwnedRoomId>>,
    ) {
        let live = self.stepped;
        self.stepped = crate::now_ms();
        let due: Vec<_> =
            match changed {
                None => client.joined_rooms(),
                Some(changed) => changed
                    .iter()
                    .chain(self.rooms.iter().filter_map(|(id, watched)| {
                        watched.invitations.next_expiry(live).map(|_| id)
                    }))
                    .collect::<HashSet<_>>()
                    .into_iter()
                    .filter_map(|id| client.get_room(id))
                    .filter(|room| room.state() == matrix_sdk::RoomState::Joined)
                    .collect(),
            };
        for room in due {
            let values: Vec<_> = sticky::live_events(&room)
                .into_iter()
                .map(sticky::Event::into_value)
                .collect();
            if values.is_empty() && !self.rooms.contains_key(room.room_id()) {
                continue;
            }
            let watched = self
                .rooms
                .entry(room.room_id().to_owned())
                .or_insert_with(|| WatchedRoom::new(&room));
            let reread = !watched.members_read
                || !watched.sticky.is_empty()
                || changed.is_none_or(|changed| changed.contains(room.room_id()));
            watched.reconcile_sticky(&values, crate::now_ms());
            for value in values {
                let allowed = watched.allowed(&room, &value).await;
                watched.invitations.apply(&value, crate::now_ms(), allowed);
            }
            if reread {
                read_call_members(&room, watched).await;
            }
            reconcile_room(report, &room, watched).await;
        }
        let left: Vec<_> = self
            .rooms
            .keys()
            .filter(|id| {
                !client
                    .get_room(id)
                    .is_some_and(|room| room.state() == matrix_sdk::RoomState::Joined)
            })
            .cloned()
            .collect();
        for id in left {
            if let Some(mut watched) = self.rooms.remove(&id) {
                emit_ended(report, watched.invitations.clear());
            }
        }
    }
}

fn state_value(event: RawAnySyncOrStrippedState) -> Option<Value> {
    match event {
        RawAnySyncOrStrippedState::Sync(raw) => serde_json::from_str(raw.json().get()).ok(),
        RawAnySyncOrStrippedState::Stripped(raw) => serde_json::from_str(raw.json().get()).ok(),
    }
}

pub(crate) async fn cached_state(room: &Room, kind: &str) -> Vec<Value> {
    room.get_state_events(kind.into())
        .await
        .unwrap_or_default()
        .into_iter()
        .filter_map(state_value)
        .collect()
}

async fn refresh_slots(room: &Room, watched: &mut WatchedRoom) {
    for slot in watched.invitations.slots_to_check(crate::now_ms()) {
        let now = Instant::now();
        if watched
            .slot_checked
            .get(&slot)
            .is_some_and(|checked| now.duration_since(*checked) < Duration::from_secs(5))
        {
            continue;
        }
        watched.slot_checked.insert(slot.clone(), now);
        let mut found = None;
        for kind in slot_types(&slot) {
            if let Ok(Some(content)) = room_slot::fetched_slot(room, kind, &slot).await {
                found = Some(content);
                break;
            }
        }
        if let Some(content) = found {
            let encrypted = room_slot::may_be_encrypted(room).await;
            watched.set_slot(&slot, &content, encrypted, now);
        } else {
            watched.invitations.slots.entry(slot).or_insert(false);
        }
    }
}

async fn withdraw_closed(room: &Room, watched: &mut WatchedRoom) {
    for invite in watched
        .invitations
        .outgoing(room.own_user_id().as_str(), crate::now_ms())
    {
        if !watched.closed_slots.contains(&invite.slot)
            || !watched.withdrawn.insert(invite.id.clone())
        {
            continue;
        }
        if room
            .send_raw(
                invite.event["type"]
                    .as_str()
                    .unwrap_or(notify::NOTIFICATION_EVENT_TYPE),
                invite_content::withdrawal(&invite.slot),
            )
            .with_sticky_duration(invite_content::sticky_duration(&invite.event))
            .await
            .is_err()
        {
            watched.withdrawn.remove(&invite.id);
        }
    }
}

fn notifies(actions: &[Action]) -> bool {
    actions
        .iter()
        .any(|action| matches!(action, Action::Notify))
}

fn emit_ended(report: &Report<'_>, ids: Vec<String>) {
    for id in ids {
        report(InviteEvent::Ended(id));
    }
}

async fn present_invite(report: &Report<'_>, room: &Room, invite: &Invite) -> bool {
    let Ok(raw) = Raw::new(&invite.event) else {
        return true;
    };
    match room.event_push_actions(&raw).await {
        Ok(Some(actions)) if notifies(&actions) => {}
        Ok(Some(_)) => return true,
        Ok(None) | Err(_) => return false,
    }
    let Ok(sender) = ruma::UserId::parse(&invite.sender) else {
        return true;
    };
    let sender_name = room
        .get_member_no_sync(&sender)
        .await
        .ok()
        .flatten()
        .and_then(|member| member.display_name().map(str::to_owned));
    let ring = invite.should_ring(
        room.own_user_id().as_str(),
        room.is_direct().await.unwrap_or(false),
    );
    let events: Vec<_> = sticky::live_events(room)
        .into_iter()
        .map(sticky::Event::into_value)
        .collect();
    let has_video = invite.has_video(&events);
    report(InviteEvent::Incoming(IncomingCall {
        room: room.clone(),
        invite_id: invite.id.clone(),
        sender,
        sender_name,
        ring,
        has_video,
        expires_at_ms: invite.expires,
    }));
    true
}

/// Later call members arrive through `observe`.
async fn read_call_members(room: &Room, watched: &mut WatchedRoom) {
    for event in cached_state(room, "org.matrix.msc3401.call.member").await {
        watched.invitations.apply(&event, crate::now_ms(), false);
    }
    watched.members_read = true;
}

async fn reconcile_room(report: &Report<'_>, room: &Room, watched: &mut WatchedRoom) {
    refresh_slots(room, watched).await;
    withdraw_closed(room, watched).await;
    let (starts, ends) = watched
        .invitations
        .reconcile(room.own_user_id().as_str(), crate::now_ms());
    emit_ended(report, ends);
    for invite in starts {
        if !present_invite(report, room, &invite).await {
            watched.invitations.retry(&invite.id);
        }
    }
}

// Megolm decryption omits the outer sticky envelope. Recover it before deciding
// whether a deployed invitation used the regular-event fallback.
pub(crate) async fn invite_event(room: &Room, event: &Value) -> Option<Value> {
    let mut event = event.clone();
    if !matches!(
        event["type"].as_str(),
        Some("m.rtc.invite" | notify::NOTIFICATION_EVENT_TYPE)
    ) || event["content"].get("slot_id").is_none()
        || event.get("sticky").is_some()
        || event.get("msc4354_sticky").is_some()
    {
        return Some(event);
    }
    if let Some(current) = sticky::live_events(room)
        .into_iter()
        .map(sticky::Event::into_value)
        .find(|current| current["event_id"] == event["event_id"])
    {
        return Some(current);
    }
    let id = ruma::EventId::parse(event["event_id"].as_str()?).ok()?;
    let response = room
        .client()
        .send(ruma::api::client::room::get_room_event::v3::Request::new(
            room.room_id().to_owned(),
            id,
        ))
        .await
        .ok()?;
    let source: Value = serde_json::from_str(response.event.json().get()).ok()?;
    if source["event_id"] != event["event_id"]
        || source["sender"] != event["sender"]
        || source["unsigned"].get("redacted_because").is_some()
    {
        return None;
    }
    for field in ["sticky", "msc4354_sticky"] {
        if let Some(value) = source.get(field) {
            event[field] = value.clone();
        }
    }
    Some(event)
}

pub(crate) async fn active_invite(room: &Room, event: &Value) -> Option<(Invite, Vec<Value>)> {
    let now = crate::now_ms();
    let event = &invite_event(room, event).await?;
    let modern = Invite::parse(event, now)?.modern;
    let mut values = if modern {
        let mut sync = sticky::StickySync::for_invites();
        let events = sync.sync(room, Duration::ZERO).await.ok()?;
        events
            .into_iter()
            .map(sticky::Event::into_value)
            .collect::<Vec<_>>()
    } else {
        let mut values: Vec<_> = sticky::live_events(room)
            .into_iter()
            .map(sticky::Event::into_value)
            .collect();
        values.push(event.clone());
        values
    };
    let candidate = values
        .iter()
        .find(|value| value["event_id"] == event["event_id"])?;
    let parsed = Invite::parse(candidate, now)?;
    if parsed.modern
        && !values.iter().any(|value| {
            slot_types(&parsed.slot).contains(&value["type"].as_str().unwrap_or_default())
                && value["state_key"] == parsed.slot
        })
    {
        for event_type in slot_types(&parsed.slot) {
            if let Ok(Some(content)) = room_slot::fetched_slot(room, event_type, &parsed.slot).await
            {
                values.push(serde_json::json!({"type":event_type, "state_key":parsed.slot, "content":content}));
                break;
            }
        }
    }
    if !modern {
        for event_type in [
            "m.room.create",
            "m.room.power_levels",
            "org.matrix.msc3401.call.member",
        ] {
            values.extend(cached_state(room, event_type).await);
        }
    }
    let invite = invites::validate_snapshot(event, &values, room.own_user_id().as_str(), now)?;
    Some((invite, values))
}

/// Whether the user should be told of this invitation, by their push rules too.
pub async fn validate_invite(room: &Room, event: &Value) -> Option<ValidatedInvite> {
    let (invite, values) = active_invite(room, event).await?;
    let Ok(raw) = Raw::new(event) else {
        return None;
    };
    if !room
        .event_push_actions(&raw)
        .await
        .ok()
        .flatten()
        .is_some_and(|actions| notifies(&actions))
    {
        return None;
    }
    let presentation = invites::InvitePresentation::from_invite(&invite, &values);
    Some(ValidatedInvite {
        ring: invite.should_ring(
            room.own_user_id().as_str(),
            room.is_direct().await.unwrap_or(false),
        ),
        has_video: presentation.has_video,
        expires_at_ms: presentation.expires_at_ms,
    })
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::room_id;
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use wiremock::{
        Mock, ResponseTemplate,
        matchers::{method, path},
    };

    use super::{WatchedRoom, Watcher, refresh_slots};
    use fake_server::store_reads::counting_client;
    use fake_server::{get, raw};

    async fn cached_open_room(server: &MatrixMockServer) -> matrix_sdk::Room {
        let client = server.client_builder().build().await;
        let room_id = room_id!("!slot:example.org");
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id).add_state_event(raw(&json!({
                    "type":"m.rtc.slot", "event_id":"$cached", "sender":client.user_id().unwrap(),
                    "state_key":"m.call#room", "origin_server_ts":1,
                    "content":{"status":"open", "application":{"type":"m.call"}}
                }))),
            )
            .await
    }

    #[tokio::test]
    async fn decrypted_invites_recover_their_original_sticky_envelope() {
        let server = MatrixMockServer::new().await;
        let room = cached_open_room(&server).await;
        let now = crate::now_ms();
        let clear = json!({"type":"org.matrix.msc4075.rtc.notification", "event_id":"$encrypted",
            "sender":"@caller:example.org", "origin_server_ts":now,
            "content":{"slot_id":"m.call#ROOM", "msc4354_sticky_key":"m.call#ROOM",
                "sender_ts":now,"lifetime":90000,"notification_type":"ring",
                "m.mentions":{"user_ids":[room.own_user_id()]}}});
        for (sticky, redacted) in [(true, false), (false, false), (false, true)] {
            let mut source = json!({"type":"m.room.encrypted", "event_id":"$encrypted",
                "sender":"@caller:example.org", "content":{"ciphertext":"encrypted"}});
            if sticky {
                source["msc4354_sticky"] = json!({"duration_ms":300_000});
            }
            if redacted {
                source["unsigned"] = json!({"redacted_because":{"type":"m.room.redaction"}});
            }
            let guard = Mock::given(method("GET"))
                .and(path(format!(
                    "/_matrix/client/v3/rooms/{}/event/$encrypted",
                    room.room_id()
                )))
                .respond_with(ResponseTemplate::new(200).set_body_json(source))
                .mount_as_scoped(server.server())
                .await;
            let recovered = super::invite_event(&room, &clear).await;
            if redacted {
                assert!(recovered.is_none());
            } else {
                let recovered = recovered.unwrap();
                assert_eq!(
                    super::Invite::parse(&recovered, now).unwrap().modern,
                    sticky
                );
                assert_eq!(recovered["content"], clear["content"]);
            }
            drop(guard);
        }
    }

    fn pending(room: &matrix_sdk::Room) -> WatchedRoom {
        let mut watched = WatchedRoom::new(room);
        let now = crate::now_ms();
        watched.invitations.apply(
            &json!({
                "type":"m.rtc.invite", "event_id":"$invite", "sender":"@caller:example.org",
                "origin_server_ts":now, "sticky":{"duration_ms":300_000},
                "content":{"slot_id":"m.call#room", "sticky_key":"m.call#room", "sender_ts":now,
                    "lifetime":90_000, "m.mentions":{"user_ids":[room.own_user_id()]}}
            }),
            now,
            false,
        );
        watched
    }

    #[tokio::test]
    async fn a_fresh_slot_closure_overrides_cached_open_state() {
        let server = MatrixMockServer::new().await;
        let room = cached_open_room(&server).await;
        let mut watched = pending(&room);
        watched
            .invitations
            .slots
            .insert("m.call#room".to_owned(), true);
        get(
            &server,
            format!(
                "/_matrix/client/v3/rooms/{}/state/m.rtc.slot/m.call%23room",
                room.room_id()
            ),
        )
        .once()
        .json(json!({"status":"closed"}))
        .await;

        refresh_slots(&room, &mut watched).await;
        assert_eq!(watched.invitations.slots.get("m.call#room"), Some(&false));
        assert!(watched.closed_slots.contains("m.call#room"));
        refresh_slots(&room, &mut watched).await;
        assert_eq!(watched.invitations.slots.get("m.call#room"), Some(&false));
    }

    #[tokio::test]
    async fn a_failed_initial_slot_refresh_does_not_trust_cached_open_state() {
        let server = MatrixMockServer::new().await;
        let room = cached_open_room(&server).await;
        let mut watched = pending(&room);
        get(
            &server,
            format!(
                "/_matrix/client/v3/rooms/{}/state/m.rtc.slot/m.call%23room",
                room.room_id()
            ),
        )
        .once()
        .with(ResponseTemplate::new(404))
        .await;

        refresh_slots(&room, &mut watched).await;
        assert_eq!(watched.invitations.slots.get("m.call#room"), Some(&false));
        assert!(!watched.closed_slots.contains("m.call#room"));
        assert!(
            watched
                .invitations
                .reconcile(room.own_user_id().as_str(), crate::now_ms())
                .0
                .is_empty()
        );
    }

    async fn watched_call_room(
        server: &MatrixMockServer,
        client: &matrix_sdk::Client,
    ) -> matrix_sdk::Room {
        let room_id = room_id!("!call:example.org");
        server
            .sync_room(
                client,
                JoinedRoomBuilder::new(room_id).add_state_event(raw(&json!({
                    "type":"org.matrix.msc3401.call.member", "event_id":"$member",
                    "sender":"@caller:example.org", "state_key":"@caller:example.org",
                    "origin_server_ts":1, "content":{}
                }))),
            )
            .await
    }

    #[tokio::test]
    async fn a_sender_permission_is_read_once_until_power_levels_change() {
        let server = MatrixMockServer::new().await;
        let (client, reads) = counting_client(&server).await;
        let room = watched_call_room(&server, &client).await;
        let mut watcher = Watcher::default();
        let decline = json!({"type":"m.rtc.decline", "sender":"@caller:example.org"});

        reads.reset();
        for _ in 0..5 {
            watcher
                .observe(&room, &decline, web_time::Instant::now())
                .await;
        }
        let first = reads.state();
        assert!(first > 0, "the first event reads power levels");

        watcher
            .observe(
                &room,
                &json!({"type":"m.room.power_levels"}),
                web_time::Instant::now(),
            )
            .await;
        watcher
            .observe(&room, &decline, web_time::Instant::now())
            .await;
        assert_eq!(
            reads.state(),
            first * 2,
            "new power levels are read once more"
        );
    }

    #[tokio::test]
    async fn a_queued_old_slot_event_cannot_reopen_a_freshly_closed_slot() {
        let server = MatrixMockServer::new().await;
        server.mock_room_state_encryption().plain().mount().await;
        let room = cached_open_room(&server).await;
        let mut watched = pending(&room);
        let received = web_time::Instant::now();
        watched.set_slot(
            "m.call#room",
            &json!({"status":"closed"}),
            false,
            received + std::time::Duration::from_millis(1),
        );
        let open = json!({"type":"m.rtc.slot", "state_key":"m.call#room",
            "content":{"status":"open", "application":{"type":"m.call"}}});
        watched.observe_state(&room, &open, received).await;
        assert_eq!(watched.invitations.slots.get("m.call#room"), Some(&false));
        watched
            .observe_state(&room, &open, received + std::time::Duration::from_millis(2))
            .await;
        assert_eq!(watched.invitations.slots.get("m.call#room"), Some(&true));
    }
}
