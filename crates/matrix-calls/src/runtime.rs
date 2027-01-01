use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use matrix_sdk::event_handler::EventHandlerDropGuard;
use matrix_sdk::executor::{JoinHandleExt as _, spawn};
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::{OwnedDeviceId, OwnedRoomId, OwnedServerName, OwnedUserId};
use matrix_sdk::{Client, Room};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Mutex, Notify};

use crate::content::content;
use crate::discover::{Discovered, ModeInfo, discover};
use crate::hangup::{self, DelayState, Postponed, Task, state_key};
use crate::host::{Backend, CallEvent, CallHost, Host, Participant, SignalingStage};
use crate::keys::{self, KeyDistributor, ReceivedKey, Rolled};
use crate::membership::{self, CallMember, StickyMemberships};
use crate::room_slot::{self, SlotBlocked};
use crate::slot::LEGACY_SLOT_ID;
use crate::{CallIntent, CallMode, announce, reactions, roster, sfu, sticky, transport};

const USE_KEY_DELAY: Duration = Duration::from_millis(keys::USE_KEY_DELAY_MS);
const UPDATE_INTERVAL: Duration = Duration::from_secs(5);
const UNRESOLVED_KEY_REPORT_MS: u64 = 30_000;
const SILENT_MEMBER_REPORT_MS: u64 = 10_000;
const RENEW_INTERVAL_MS: u64 = 600_000;
const STICKY_RENEW_INTERVAL_MS: u64 = 3_300_000;
const SLOT_CHECK_INTERVAL_MS: u64 = 5_000;

struct PendingKey {
    sender: OwnedUserId,
    device: OwnedDeviceId,
    key: ReceivedKey,
    received: u64,
    reported: bool,
}

pub(crate) struct State {
    own: CallMember,
    sticky: StickyMemberships,
    members: Vec<CallMember>,
    emitted_members: Option<Vec<Participant>>,
    backends: BTreeMap<String, Backend>,
    /// Foci that lead to a room we are already in, by the backend connected to it.
    backend_aliases: BTreeMap<String, String>,
    pending_keys: Vec<PendingKey>,
    latest_keys: HashMap<(String, u8), (u64, Vec<u8>)>,
    member_first_seen: HashMap<String, u64>,
    silent_reported: HashSet<String>,
    unverified_devices: HashSet<(OwnedUserId, OwnedDeviceId)>,
    rotation_due_ms: Option<u64>,
    distributor: Option<Arc<Mutex<KeyDistributor>>>,
    own_observed: bool,
    revision: u64,
    intent: Option<CallIntent>,
    slot_closed: bool,
    removed: bool,
    slot_checked_ms: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum OwnUpdate {
    ScreenSharing(bool),
    Deafened(bool),
    Intent(Option<CallIntent>),
}

impl State {
    pub(crate) fn left_because_slot_closed(&self) -> bool {
        self.slot_closed && self.own.mode == CallMode::Matrix2
    }

    const fn apply(&mut self, update: OwnUpdate) -> OwnUpdate {
        match update {
            OwnUpdate::ScreenSharing(active) => {
                OwnUpdate::ScreenSharing(std::mem::replace(&mut self.own.screen_sharing, active))
            }
            OwnUpdate::Deafened(active) => {
                OwnUpdate::Deafened(std::mem::replace(&mut self.own.deafened, active))
            }
            OwnUpdate::Intent(intent) => {
                OwnUpdate::Intent(std::mem::replace(&mut self.intent, intent))
            }
        }
    }

    fn new(
        own: CallMember,
        members: Vec<CallMember>,
        sticky: StickyMemberships,
        room_id: &OwnedRoomId,
        encrypt_media: bool,
        intent: Option<CallIntent>,
    ) -> Self {
        let distributor = encrypt_media.then(|| {
            Arc::new(Mutex::new(KeyDistributor::new(
                room_id.clone(),
                own.user_id.clone(),
                own.own_device_id().to_owned(),
                own.member_id
                    .clone()
                    .unwrap_or_else(|| own.identity.clone()),
                own.identity.clone(),
                own.slot,
            )))
        });
        let slot_checked_ms = if own.mode == CallMode::Matrix2 {
            crate::now_ms()
        } else {
            0
        };
        Self {
            own,
            members,
            sticky,
            distributor,
            emitted_members: None,
            backends: BTreeMap::new(),
            backend_aliases: BTreeMap::new(),
            pending_keys: Vec::new(),
            latest_keys: HashMap::new(),
            member_first_seen: HashMap::new(),
            silent_reported: HashSet::new(),
            unverified_devices: HashSet::new(),
            rotation_due_ms: None,
            revision: 0,
            own_observed: false,
            intent,
            slot_closed: false,
            removed: false,
            slot_checked_ms,
        }
    }

    fn connected_backend_id(
        &self,
        room_id: &OwnedRoomId,
        member: &CallMember,
        focus: &str,
    ) -> String {
        let id = focus_backend_id(room_id, &self.own, member, focus);
        self.backend_aliases.get(&id).cloned().unwrap_or(id)
    }

    fn members_on<'a>(
        &'a self,
        room_id: &'a OwnedRoomId,
        id: &'a str,
    ) -> impl Iterator<Item = (&'a CallMember, &'a str)> {
        self.members.iter().filter_map(move |member| {
            let focus = member_service(member)?;
            (focus_backend_id(room_id, &self.own, member, focus) == id).then_some((member, focus))
        })
    }

    /// A focus can claim any URL and room, so only a token from the homeserver of all of a
    /// service's users may replace that service.
    fn can_stand_in(&self, room_id: &OwnedRoomId, sfu_id: &str, service_id: &str) -> bool {
        let Some(issuer) = self
            .members_on(room_id, sfu_id)
            .find_map(|(member, focus)| member.focus_servers.get(focus))
        else {
            return false;
        };
        let mut users = self.members_on(room_id, service_id).peekable();
        users.peek().is_some()
            && users.all(|(member, focus)| {
                !membership::is_sfu_url(focus) && member.user_id.server_name() == issuer
            })
    }

    /// Joining a room twice would show us to ourselves as another participant.
    fn add_backend(&mut self, room_id: &OwnedRoomId, publisher_id: &str, backend: Backend) {
        let granted = sfu::jwt_room(&backend.jwt);
        let in_room: Vec<String> = self
            .backends
            .values()
            .filter(|connected| {
                same_service(&connected.url, &backend.url)
                    && sfu::jwt_room(&connected.jwt) == granted
            })
            .map(|connected| connected.id.clone())
            .collect();
        if let Some(connected) = in_room
            .iter()
            .find(|id| *id == publisher_id || self.can_stand_in(room_id, id, &backend.id))
        {
            self.backend_aliases.insert(backend.id, connected.clone());
            return;
        }
        for id in in_room {
            if self.can_stand_in(room_id, &backend.id, &id) {
                self.backends.remove(&id);
                self.backend_aliases.insert(id, backend.id.clone());
            }
        }
        self.backends.insert(backend.id.clone(), backend);
    }
}

fn participants(
    members: &[CallMember],
    unverified: &HashSet<(OwnedUserId, OwnedDeviceId)>,
) -> Vec<Participant> {
    members
        .iter()
        .map(|member| Participant {
            user_id: member.user_id.clone(),
            device_id: member
                .device_id
                .as_ref()
                .map_or_else(String::new, ToString::to_string),
            identity: member.identity.clone(),
            alternate_identity: member.alternate_identity.clone(),
            backend_id: None,
            joined_ts: member.joined_ts,
            screen_sharing: member.screen_sharing,
            deafened: member.deafened,
            unverified_device: member.device_id.as_ref().is_some_and(|device| {
                unverified.contains(&(member.user_id.clone(), device.clone()))
            }),
        })
        .collect()
}

fn backend_id(room_id: &OwnedRoomId, service: &str) -> String {
    membership::hashed_id(&[room_id.as_str(), service.trim_end_matches('/')])
}

/// The server name is part of the id, or a member could redirect another's token request.
fn focus_backend_id(
    room_id: &OwnedRoomId,
    own: &CallMember,
    member: &CallMember,
    focus: &str,
) -> String {
    match member.focus_servers.get(focus) {
        Some(server) if server != own.user_id.server_name() => membership::hashed_id(&[
            room_id.as_str(),
            focus.trim_end_matches('/'),
            server.as_str(),
        ]),
        _ => backend_id(room_id, focus),
    }
}

fn publisher_backend_id(room_id: &OwnedRoomId, own: &CallMember) -> String {
    let focus = own.foci.first().map_or("", String::as_str);
    focus_backend_id(room_id, own, own, focus)
}

fn member_service(member: &CallMember) -> Option<&str> {
    member.foci.first().map(String::as_str)
}

async fn provision_focus(
    host: &Host,
    room: &Room,
    own: &CallMember,
    focus: &str,
    server_name: Option<&ruma::ServerName>,
) -> Result<sfu::Provisioned, sfu::ProvisionError> {
    let member_id = own.member_id.as_deref().unwrap_or(&own.identity);
    if membership::is_sfu_url(focus) {
        sfu::provision_from_homeserver(room, focus, server_name, own.slot, member_id).await
    } else {
        let http = host.http_client().ok_or(sfu::ProvisionError::Unreachable)?;
        sfu::provision(&http, room, focus, own.own_device_id()).await
    }
}

async fn publish_membership(
    room: &Room,
    own: &CallMember,
    intent: Option<CallIntent>,
) -> Result<ruma::OwnedEventId, matrix_sdk::Error> {
    let room_id = room.room_id().to_owned();
    let body = content(&room_id, own, intent);
    if own.mode == CallMode::Matrix2 {
        sticky::send_member(room, &body).await
    } else {
        let key = state_key(room, own);
        let raw = ruma::serde::Raw::new(&body)?.cast_unchecked();
        Ok(room
            .send_state_event_raw(&StateEventType::CallMember.to_string(), key.as_ref(), raw)
            .await?
            .event_id)
    }
}

async fn retract(room: &Room, own: &CallMember, delay: Option<String>) {
    let client = room.client();
    announce::withdraw(room, own, false).await;
    if own.mode != CallMode::Matrix2 {
        if let Some(delay) = delay
            && hangup::fire(&client, &delay).await
        {
            return;
        }
        if let Err(error) = send_left_membership(room, own, false).await {
            tracing::warn!(?error, "could not retract a call membership");
        }
        return;
    }
    let left = send_left_membership(room, own, false).await.is_ok();
    match delay {
        Some(delay) if left => {
            hangup::cancel(&client, &delay).await;
        }
        Some(delay) if hangup::fire(&client, &delay).await => {}
        _ if left => {}
        _ => tracing::warn!("could not retract sticky call membership"),
    }
}

async fn send_left_membership(
    room: &Room,
    own: &CallMember,
    slot_closed: bool,
) -> Result<(), matrix_sdk::Error> {
    if own.mode == CallMode::Matrix2 {
        let code = if slot_closed {
            sticky::LeaveCode::SlotClosed
        } else {
            sticky::LeaveCode::Leave
        };
        let left = sticky::LeaveOut::new(own.slot, own.member_id.clone(), code);
        sticky::send_member(room, left).await?;
    } else {
        room.send_state_event_for_key(&state_key(room, own), membership::left_membership())
            .await?;
    }
    Ok(())
}

struct Published {
    event: ruma::OwnedEventId,
    provision: sfu::Provisioned,
    delay: Option<String>,
    postpone: Option<Task>,
}

#[derive(Debug, thiserror::Error)]
pub enum JoinError {
    #[error("not logged in")]
    NotLoggedIn,
    #[error("the homeserver or a peer does not support a Matrix 2.0 call")]
    Matrix2Unsupported,
    #[error("no focus to publish on")]
    NoFocus,
    #[error("the call slot is not open")]
    Slot(SlotBlocked),
    #[error("could not publish the call membership")]
    Membership(#[source] matrix_sdk::Error),
    #[error("could not get a token from {service}")]
    Provision {
        service: String,
        source: sfu::ProvisionError,
    },
    #[error("SFU publisher identity mismatch")]
    IdentityMismatch,
    #[error("call membership was not confirmed")]
    NotConfirmed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModeReason {
    Requested,
    StickyOnly,
    StickyPeer,
    LegacyPeer,
    Fresh,
}

async fn publish(
    host: &Host,
    room: &Room,
    own: &CallMember,
    service: &str,
    encrypted: bool,
    intent: Option<CallIntent>,
) -> Result<Published, JoinError> {
    if own.mode == CallMode::Matrix2 {
        match room_slot::ensure_open_slot(room, encrypted, own.slot).await {
            Ok(()) | Err(SlotBlocked::Missing) => {}
            Err(blocked) => return Err(JoinError::Slot(blocked)),
        }
    }
    let delay = hangup::schedule(room, own).await;
    let postpone = delay
        .clone()
        .map(|id| hangup::keep_postponing(room.client(), id));
    let published = async {
        let event = publish_membership(room, own, intent)
            .await
            .map_err(JoinError::Membership)?;
        let server = own.focus_servers.get(service).map(AsRef::as_ref);
        let provision = provision_focus(host, room, own, service, server)
            .await
            .map_err(|source| JoinError::Provision {
                service: service.to_owned(),
                source,
            })?;
        if provision.identity != own.identity {
            return Err(JoinError::IdentityMismatch);
        }
        Ok((event, provision))
    };
    match published.await {
        Ok((event, provision)) => Ok(Published {
            event,
            provision,
            delay,
            postpone,
        }),
        Err(error) => {
            drop(postpone);
            retract(room, own, delay).await;
            Err(error)
        }
    }
}

async fn publish_elsewhere(
    host: &Host,
    room: &Room,
    own: &CallMember,
    configured: Option<String>,
    intent: Option<CallIntent>,
) -> Option<(CallMember, sfu::Provisioned)> {
    let service = if own.mode == CallMode::Matrix2 {
        transport::stable_transports(&room.client())
            .await
            .into_iter()
            .next()?
    } else {
        transport::resolve_focus(&[], configured, room).await?
    };
    if own
        .foci
        .first()
        .is_some_and(|current| same_service(current, &service))
    {
        return None;
    }
    let moved = CallMember {
        foci: vec![service.clone()],
        identity: membership::backend_identity(
            &own.user_id,
            own.own_device_id(),
            own.member_id.as_deref().unwrap_or(&own.identity),
            &service,
        ),
        ..own.clone()
    };
    match provision_focus(host, room, &moved, &service, None).await {
        Ok(provision) if provision.identity == moved.identity && provision.can_publish => {
            if let Err(error) = publish_membership(room, &moved, intent).await {
                tracing::warn!(%error, "could not move the call membership to our own focus");
                return None;
            }
            Some((moved, provision))
        }
        Ok(_) => None,
        Err(error) => {
            tracing::warn!(%error, "could not provision our own focus");
            None
        }
    }
}

async fn publish_where_allowed(
    host: &Host,
    room: &Room,
    state: &parking_lot::Mutex<State>,
    encrypted: bool,
    configured: Option<String>,
) -> Result<(CallMember, Published), JoinError> {
    let (mut own, intent) = {
        let state = state.lock();
        (state.own.clone(), state.intent)
    };
    let service = own.foci.first().cloned().ok_or(JoinError::NoFocus)?;
    let mut published = publish(host, room, &own, &service, encrypted, intent).await?;
    if !published.provision.can_publish
        && let Some((moved, provision)) =
            publish_elsewhere(host, room, &own, configured, intent).await
    {
        own = moved;
        published.provision = provision;
    }
    if !published.provision.can_publish {
        tracing::warn!("no focus lets this account publish, joining listen-only");
    }
    let distributor = {
        let mut state = state.lock();
        state.own = own.clone();
        state.distributor.clone()
    };
    if let Some(distributor) = distributor {
        distributor.lock().await.set_identity(own.identity.clone());
    }
    Ok((own, published))
}

fn join_handlers(
    host: &Host,
    room: &Room,
    state: &Arc<parking_lot::Mutex<State>>,
    encrypt_media: bool,
) -> (Arc<Notify>, Vec<EventHandlerDropGuard>) {
    let client = room.client();
    let room_id = room.room_id().to_owned();
    let wake = Arc::new(Notify::new());
    let mut handlers = vec![watch_members(&client, &room_id, wake.clone())];
    handlers.push(watch_redactions(
        &client,
        &room_id,
        state.clone(),
        wake.clone(),
    ));
    handlers.push(watch_reactions(host, &client, &room_id, state.clone()));
    if encrypt_media {
        handlers.extend(watch_keys(host, &client, room_id, state.clone()));
    }
    (wake, handlers)
}

async fn confirm_join(
    host: &Host,
    room: &Room,
    state: &parking_lot::Mutex<State>,
    provision: &sfu::Provisioned,
    membership_event: &ruma::OwnedEventId,
) -> Option<(String, Vec<Backend>)> {
    let (own, intent) = {
        let state = state.lock();
        (state.own.clone(), state.intent)
    };
    let publisher_id = publisher_backend_id(&room.room_id().to_owned(), &own);
    state.lock().backends.insert(
        publisher_id.clone(),
        Backend {
            id: publisher_id.clone(),
            url: provision.url.clone(),
            jwt: provision.jwt.clone(),
            identity: provision.identity.clone(),
        },
    );
    if refresh(host, room, state).await != Refreshed::Current {
        return None;
    }
    let (backends, was_running) = {
        let state = state.lock();
        (
            state.backends.values().cloned().collect(),
            state
                .members
                .iter()
                .any(|member| !member.is_own(&own.user_id, own.own_device_id())),
        )
    };
    if !was_running {
        announce::announce(room, membership_event, &own, intent).await;
    }
    Some((publisher_id, backends))
}

fn same_service(left: &str, right: &str) -> bool {
    left.trim_end_matches('/') == right.trim_end_matches('/')
}

#[derive(Debug, Clone)]
pub struct JoinOptions {
    /// The focus to fall back to when neither the call nor the server has one.
    pub focus: Option<String>,
    /// `None` picks the mode the others in the call use.
    pub mode: Option<CallMode>,
    pub intent: Option<CallIntent>,
    /// Whether the room, and so the media, is encrypted.
    pub encrypted: bool,
    /// Tells the sync connections of concurrent calls apart.
    pub connection: u32,
}

/// What the app needs to connect.
#[derive(Debug, Clone)]
pub struct Joined {
    pub url: String,
    pub jwt: String,
    pub identity: String,
    pub mode: CallMode,
    pub mode_reason: ModeReason,
    pub sticky_available: bool,
    pub peer_modes: Vec<CallMode>,
    pub can_publish: bool,
    pub publisher_id: String,
    pub backends: Vec<Backend>,
}

/// A call whose membership is out, but that nothing keeps alive yet.
pub struct PendingCall {
    host: Host,
    room: Room,
    own: CallMember,
    state: Arc<parking_lot::Mutex<State>>,
    encrypted: bool,
    delay: Option<String>,
    postpone: Option<Task>,
    wake: Arc<Notify>,
    handlers: Vec<EventHandlerDropGuard>,
    sticky_sync: Option<sticky::StickySync>,
    joined: Joined,
}

/// Publishes the membership of this device and gets the tokens to connect with.
///
/// # Errors
///
/// When the call cannot be joined. Nothing of the attempt is left in the room.
pub async fn join(
    host: Arc<dyn CallHost>,
    room: Room,
    options: JoinOptions,
) -> Result<PendingCall, JoinError> {
    let JoinOptions {
        focus,
        mode,
        intent,
        encrypted,
        connection,
    } = options;
    let Discovered {
        own,
        members,
        sticky,
        sticky_sync,
        mode_info,
    } = discover(&room, connection, encrypted, focus.clone(), mode).await?;
    let state = Arc::new(parking_lot::Mutex::new(State::new(
        own,
        members,
        sticky,
        &room.room_id().to_owned(),
        encrypted,
        intent,
    )));
    let (wake, handlers) = join_handlers(&host, &room, &state, encrypted);
    let (
        own,
        Published {
            event,
            provision,
            delay,
            postpone,
        },
    ) = publish_where_allowed(&host, &room, &state, encrypted, focus).await?;
    let confirmed = if host.is_current() {
        confirm_join(&host, &room, &state, &provision, &event)
            .await
            .ok_or(JoinError::NotConfirmed)
    } else {
        Err(JoinError::NotLoggedIn)
    };
    let (publisher_id, backends) = match confirmed {
        Ok(confirmed) => confirmed,
        Err(error) => {
            drop(postpone);
            retract(&room, &own, delay).await;
            return Err(error);
        }
    };
    let ModeInfo {
        reason: mode_reason,
        sticky_available,
        peer_modes,
    } = mode_info;
    let joined = Joined {
        url: provision.url,
        jwt: provision.jwt,
        identity: provision.identity,
        mode: own.mode,
        mode_reason,
        sticky_available,
        peer_modes,
        can_publish: provision.can_publish,
        publisher_id,
        backends,
    };
    Ok(PendingCall {
        host,
        room,
        own,
        state,
        encrypted,
        delay,
        postpone,
        wake,
        handlers,
        sticky_sync,
        joined,
    })
}

impl PendingCall {
    /// Keeps the membership alive and follows the others in the call.
    #[must_use]
    pub fn start(self) -> (Call, Joined) {
        let delay = DelayState::shared(self.delay);
        drop(self.postpone);
        let handle = CallHandle {
            room: self.room,
            state: self.state,
            delay,
        };
        let postpone = hangup::keep_postponing_shared(
            handle.room.client(),
            handle.delay.clone(),
            self.wake.clone(),
        );
        let context = UpdateContext {
            host: self.host,
            room: handle.room.clone(),
            state: handle.state.clone(),
            wake: self.wake,
            delay: handle.delay.clone(),
            encrypted: self.encrypted,
        };
        let call = Call {
            handle,
            updates: spawn(context.run(self.sticky_sync)).abort_on_drop(),
            postpone,
            _handlers: self.handlers,
        };
        (call, self.joined)
    }

    /// Takes the membership back.
    pub async fn abort(self) {
        drop(self.postpone);
        retract(&self.room, &self.own, self.delay).await;
    }
}

/// A joined call. Dropping it stops all work on it, but only `hang_up` tells the others.
pub struct Call {
    handle: CallHandle,
    updates: Task,
    postpone: Task,
    _handlers: Vec<EventHandlerDropGuard>,
}

impl Call {
    #[must_use]
    pub const fn handle(&self) -> &CallHandle {
        &self.handle
    }

    /// # Errors
    ///
    /// When the others could not be told. The membership then ends when it expires.
    pub async fn hang_up(self) -> Result<(), matrix_sdk::Error> {
        drop(self.updates);
        drop(self.postpone);
        self.handle.hang_up().await
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ReactionError {
    #[error("no own call membership event")]
    NotAnnounced,
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Sdk(#[from] matrix_sdk::Error),
}

/// A cloneable handle to a joined [`Call`].
#[derive(Clone)]
pub struct CallHandle {
    room: Room,
    state: Arc<parking_lot::Mutex<State>>,
    delay: Arc<Mutex<DelayState>>,
}

impl CallHandle {
    #[must_use]
    pub const fn room(&self) -> &Room {
        &self.room
    }

    /// Tells the others of a change to the own membership.
    ///
    /// # Errors
    ///
    /// When the membership cannot be sent. The change is then undone.
    pub async fn update(&self, update: OwnUpdate) -> Result<(), matrix_sdk::Error> {
        update_own(&self.room, &self.state, &self.delay, update).await
    }

    /// # Errors
    ///
    /// When the own membership is not out yet, or the reaction cannot be sent.
    pub async fn react(
        &self,
        emoji: String,
        name: String,
        sound: Option<String>,
    ) -> Result<(), ReactionError> {
        let event_id = self
            .state
            .lock()
            .own
            .event_id
            .clone()
            .ok_or(ReactionError::NotAnnounced)?;
        let content = serde_json::to_value(reactions::CallReactionEventContent {
            relates_to: ruma::events::relation::Reference::new(event_id),
            emoji,
            name,
            sound,
        })?;
        self.room
            .send_raw("io.element.call.reaction", content)
            .await?;
        Ok(())
    }

    /// Says that the media is now encrypted with the own key of this index.
    pub async fn confirm_own_key(&self, key_index: u8) {
        let distributor = self.state.lock().distributor.clone();
        if let Some(distributor) = distributor {
            distributor.lock().await.confirm_in_use(key_index);
        }
    }

    async fn hang_up(&self) -> Result<(), matrix_sdk::Error> {
        let (slot_closed, own) = {
            let state = self.state.lock();
            (state.left_because_slot_closed(), state.own.clone())
        };
        announce::withdraw(&self.room, &own, slot_closed).await;
        let client = self.room.client();
        let previous = std::mem::replace(&mut *self.delay.lock().await, DelayState::Left);
        match previous {
            DelayState::Armed(id) if own.mode == CallMode::Matrix2 => {
                send_left_membership(&self.room, &own, slot_closed).await?;
                hangup::cancel(&client, &id).await;
                Ok(())
            }
            DelayState::Armed(id) if hangup::fire(&client, &id).await => Ok(()),
            _ => send_left_membership(&self.room, &own, slot_closed).await,
        }
    }
}

fn own_is_present(members: &[CallMember], own: &CallMember) -> bool {
    members.iter().any(|member| {
        member.user_id == own.user_id
            && member.member_id == own.member_id
            && (member.device_id.is_none() || member.is_own(&own.user_id, own.own_device_id()))
    })
}

#[derive(Debug, PartialEq, Eq)]
enum Refreshed {
    Current,
    Absent,
    Ended,
    SlotClosed,
    Removed,
}

async fn current_members(
    room: &Room,
    shared: &parking_lot::Mutex<State>,
) -> Result<(Vec<CallMember>, CallMember), Refreshed> {
    let (slot, mut sticky) = {
        let state = shared.lock();
        let sticky = if state.slot_closed {
            Vec::new()
        } else {
            state.sticky.members(crate::now_ms())
        };
        (state.own.slot, sticky)
    };
    sticky.retain(|member| member.slot == slot);
    let mut members = if slot == LEGACY_SLOT_ID {
        membership::active_members(room).await
    } else {
        Vec::new()
    };
    roster::merge_sticky(&mut members, sticky);
    let own = {
        let mut state = shared.lock();
        let present = own_is_present(&members, &state.own);
        if !present && state.own_observed {
            return Err(Refreshed::Absent);
        }
        if !present && crate::now_ms().saturating_sub(state.own.created_ts) > 30_000 {
            return Err(Refreshed::Ended);
        }
        state.own_observed |= present;
        let observed = members
            .iter()
            .find(|member| {
                member.user_id == state.own.user_id && member.member_id == state.own.member_id
            })
            .and_then(|member| member.event_id.clone());
        if observed.is_some() {
            state.own.event_id = observed;
        }
        state.own.clone()
    };
    members.retain(|member| {
        !(member.is_own(&own.user_id, own.own_device_id())
            || member.user_id == own.user_id && member.member_id == own.member_id)
    });
    members.push(own.clone());
    Ok((members, own))
}

async fn verified_members(
    room: &Room,
    members: Vec<CallMember>,
    own: &CallMember,
) -> Vec<CallMember> {
    let mut verified = Vec::new();
    for member in members {
        if member.is_own(&own.user_id, own.own_device_id())
            || room
                .get_member(&member.user_id)
                .await
                .ok()
                .flatten()
                .is_some_and(|user| {
                    user.membership() == &ruma::events::room::member::MembershipState::Join
                })
        {
            verified.push(member);
        } else {
            tracing::info!(
                user_id = %member.user_id,
                device_id = ?member.device_id,
                "ignoring a call membership of a user who is not joined in the local room state"
            );
        }
    }
    verified
}

fn wanted_backends(
    room: &Room,
    verified: &[CallMember],
    own: &CallMember,
) -> BTreeMap<String, (String, Option<OwnedServerName>)> {
    let mut wanted = BTreeMap::new();
    for member in verified {
        if let Some(service) = member_service(member) {
            wanted.insert(
                focus_backend_id(&room.room_id().to_owned(), own, member, service),
                (
                    service.to_owned(),
                    member.focus_servers.get(service).cloned(),
                ),
            );
        }
    }
    let own_service = own.foci.first().cloned().unwrap_or_default();
    let publisher_id = publisher_backend_id(&room.room_id().to_owned(), own);
    wanted.insert(
        publisher_id,
        (
            own_service.clone(),
            own.focus_servers.get(&own_service).cloned(),
        ),
    );
    wanted
}

async fn refresh(host: &Host, room: &Room, shared: &parking_lot::Mutex<State>) -> Refreshed {
    recheck_slot(room, shared).await;
    {
        let state = shared.lock();
        if state.left_because_slot_closed() {
            return Refreshed::SlotClosed;
        }
        if state.removed {
            return Refreshed::Removed;
        }
    }
    let (members, own) = match current_members(room, shared).await {
        Ok(current) => current,
        Err(outcome) => return outcome,
    };
    let verified = verified_members(room, members, &own).await;
    let wanted = wanted_backends(room, &verified, &own);
    let missing = {
        let mut state = shared.lock();
        set_members(
            host,
            &room.room_id().to_owned(),
            &mut state,
            verified.clone(),
        );
        state.backends.retain(|id, _| wanted.contains_key(id));
        let State {
            backends,
            backend_aliases,
            ..
        } = &mut *state;
        backend_aliases
            .retain(|id, target| wanted.contains_key(id) && backends.contains_key(target));
        emit_pending(host, &room.room_id().to_owned(), &mut state);
        wanted
            .into_iter()
            .filter(|(id, _)| {
                !state.backends.contains_key(id) && !state.backend_aliases.contains_key(id)
            })
            .map(|(id, (url, server))| (id, url, server))
            .collect::<Vec<_>>()
    };
    provision_missing(host, room, shared, &own, missing).await;
    publish_update(host, room, shared).await;
    Refreshed::Current
}

fn set_members(host: &Host, room_id: &OwnedRoomId, state: &mut State, members: Vec<CallMember>) {
    let previous = std::mem::replace(&mut state.members, members);
    // Moving to an SFU URL changes a member's identity, and its key can arrive before the move.
    for member in &state.members {
        if member.is_own(&state.own.user_id, state.own.own_device_id()) {
            continue;
        }
        let Some(before) = previous.iter().find(|before| {
            before.user_id == member.user_id
                && before.device_id == member.device_id
                && before.member_id == member.member_id
                && (&before.identity, &before.alternate_identity)
                    != (&member.identity, &member.alternate_identity)
        }) else {
            continue;
        };
        let Some(service) = member_service(member) else {
            continue;
        };
        let backend_id = state.connected_backend_id(room_id, member, service);
        let keys: Vec<_> = state
            .latest_keys
            .iter()
            .filter(|((identity, _), _)| *identity == before.identity)
            .map(|((_, index), key)| (*index, key.clone()))
            .collect();
        for (index, (sent_ts, key)) in keys {
            emit_member_key(host, member, &backend_id, index, &key);
            state
                .latest_keys
                .insert((member.identity.clone(), index), (sent_ts, key));
        }
    }
}

fn emit_member_key(host: &Host, member: &CallMember, backend_id: &str, key_index: u8, key: &[u8]) {
    for identity in std::iter::once(&member.identity).chain(&member.alternate_identity) {
        host.emit(CallEvent::EncryptionKey {
            identity: identity.clone(),
            backend_id: Some(backend_id.to_owned()),
            key_index,
            key: STANDARD.encode(key),
            own: false,
        });
    }
}

async fn recheck_slot(room: &Room, shared: &parking_lot::Mutex<State>) {
    let now = crate::now_ms();
    let (due, encrypted, slot) = {
        let state = shared.lock();
        (
            (state.own.mode == CallMode::Matrix2
                || state
                    .sticky
                    .members(now)
                    .iter()
                    .any(|member| member.slot == state.own.slot))
                && now.saturating_sub(state.slot_checked_ms) >= SLOT_CHECK_INTERVAL_MS,
            state.distributor.is_some(),
            state.own.slot,
        )
    };
    if due {
        let closed = room_slot::look_up_slot(room, encrypted, slot)
            .await
            .closed();
        let mut state = shared.lock();
        state.slot_closed = closed;
        state.slot_checked_ms = now;
    }
}

async fn provision_missing(
    host: &Host,
    room: &Room,
    shared: &parking_lot::Mutex<State>,
    own: &CallMember,
    missing: Vec<(String, String, Option<OwnedServerName>)>,
) {
    let member_id = own.member_id.as_deref().unwrap_or(&own.identity);
    let publisher_id = publisher_backend_id(&room.room_id().to_owned(), own);
    for (id, service, server_name) in missing {
        let identity =
            membership::backend_identity(&own.user_id, own.own_device_id(), member_id, &service);
        let provision = provision_focus(host, room, own, &service, server_name.as_deref()).await;
        match provision {
            Ok(provision) if provision.identity == identity => {
                shared.lock().add_backend(
                    &room.room_id().to_owned(),
                    &publisher_id,
                    Backend {
                        id,
                        url: provision.url,
                        jwt: provision.jwt,
                        identity: provision.identity,
                    },
                );
            }
            Ok(_) | Err(_) => host.emit(CallEvent::SignalingError {
                stage: SignalingStage::Provision,
                fatal: false,
            }),
        }
    }
}

pub(crate) async fn update_own(
    room: &Room,
    state: &parking_lot::Mutex<State>,
    delay: &Mutex<DelayState>,
    update: OwnUpdate,
) -> Result<(), matrix_sdk::Error> {
    // Held across the publish, so a hangup cannot leave between the check and the republish.
    let delay = delay.lock().await;
    if matches!(*delay, DelayState::Left) {
        return Ok(());
    }
    let (previous, own, intent) = {
        let mut state = state.lock();
        let previous = state.apply(update);
        (previous, state.own.clone(), state.intent)
    };
    if previous == update {
        return Ok(());
    }
    if let Err(error) = publish_membership(room, &own, intent).await {
        state.lock().apply(previous);
        return Err(error);
    }
    Ok(())
}

fn emit_members(host: &Host, room_id: &OwnedRoomId, state: &mut State) {
    let mut views = participants(&state.members, &state.unverified_devices);
    for (view, member) in views.iter_mut().zip(&state.members) {
        view.backend_id = member_service(member)
            .map(|service| state.connected_backend_id(room_id, member, service));
    }
    if state.emitted_members.as_ref() != Some(&views) {
        state.emitted_members = Some(views.clone());
        host.emit(CallEvent::Members(views));
    }
}

fn emit_roster(
    host: &Host,
    room: &Room,
    shared: &parking_lot::Mutex<State>,
) -> (Vec<CallMember>, Option<Arc<Mutex<KeyDistributor>>>, String) {
    let mut state = shared.lock();
    emit_members(host, &room.room_id().to_owned(), &mut state);
    let publisher_id = publisher_backend_id(&room.room_id().to_owned(), &state.own);
    report_silent_members(&mut state, crate::now_ms());
    state.revision = state.revision.saturating_add(1);
    host.emit(CallEvent::Backends {
        revision: state.revision,
        publisher_id: publisher_id.clone(),
        backends: state.backends.values().cloned().collect(),
    });
    (
        state.members.clone(),
        state.distributor.clone(),
        publisher_id,
    )
}

fn log_rolled(rolled: &Rolled, members: usize) {
    match rolled {
        Rolled::Nothing => {}
        Rolled::Deferred { wait_ms } => tracing::info!(
            members = members,
            wait_ms,
            "deferred the call media key rotation until the previous key is in use"
        ),
        Rolled::Shared => tracing::info!(
            members = members,
            "shared the call media key with new members"
        ),
        Rolled::Reshared => tracing::debug!(
            members = members,
            "shared the call media key again with every member"
        ),
        Rolled::Rotated {
            announcement,
            first,
        } => tracing::info!(
            members = members,
            index = announcement.index,
            first,
            "rotated the call media key"
        ),
    }
}

async fn publish_update(host: &Host, room: &Room, shared: &parking_lot::Mutex<State>) {
    let (verified, distributor, publisher_id) = emit_roster(host, room, shared);
    let Some(distributor) = distributor else {
        return;
    };
    let rolled = distributor.lock().await.roll(room, &verified).await;
    shared.lock().rotation_due_ms = match &rolled {
        Rolled::Deferred { wait_ms } => Some(crate::now_ms().saturating_add(*wait_ms)),
        _ => None,
    };
    log_rolled(&rolled, verified.len());
    if let Rolled::Rotated {
        announcement,
        first,
    } = rolled
    {
        let event = CallEvent::EncryptionKey {
            identity: announcement.identity,
            backend_id: Some(publisher_id),
            key_index: announcement.index,
            key: announcement.encoded,
            own: true,
        };
        if first {
            host.emit(event);
        } else {
            let emitter = host.clone();
            host.spawn(Box::pin(async move {
                matrix_sdk::sleep::sleep(USE_KEY_DELAY).await;
                emitter.emit(event);
            }));
        }
    }
}

fn emit_pending(host: &Host, room_id: &OwnedRoomId, state: &mut State) {
    let pending = std::mem::take(&mut state.pending_keys);
    for pending in pending {
        let member = state.members.iter().find(|member| {
            member.user_id == pending.sender
                && member.device_id.as_deref() == Some(pending.device.as_ref())
                && (member.mode != CallMode::Matrix2
                    || (member.member_id.is_some() && member.member_id == pending.key.member_id))
        });
        if let Some(member) = member
            && let Some(service) = member_service(member)
        {
            let slot = (member.identity.clone(), pending.key.index);
            let sent_ts = pending.key.sent_ts.unwrap_or(pending.received);
            let latest = state.latest_keys.get(&slot);
            if latest.is_some_and(|(latest, _)| *latest > sent_ts) {
                tracing::info!(
                    sender = %pending.sender,
                    index = pending.key.index,
                    "dropping an out of order call media key"
                );
                continue;
            }
            let repeated = latest.is_some_and(|(_, key)| *key == pending.key.key);
            state
                .latest_keys
                .insert(slot, (sent_ts, pending.key.key.clone()));
            if repeated {
                continue;
            }
            let waited = crate::now_ms().saturating_sub(pending.received);
            if pending.reported {
                tracing::warn!("a call media key resolved after {waited}ms");
            }
            emit_member_key(
                host,
                member,
                &state.connected_backend_id(room_id, member, service),
                pending.key.index,
                &pending.key.key,
            );
        } else {
            let mut pending = pending;
            if !pending.reported
                && crate::now_ms().saturating_sub(pending.received) >= UNRESOLVED_KEY_REPORT_MS
            {
                pending.reported = true;
                tracing::warn!(
                    reported = true,
                    "a call media key is still unresolved after {UNRESOLVED_KEY_REPORT_MS}ms: {}",
                    unresolved_reason(&pending, &state.members)
                );
            }
            state.pending_keys.push(pending);
        }
    }
}

fn report_silent_members(state: &mut State, now_ms: u64) {
    if state.distributor.is_none() {
        return;
    }
    let members = state.members.clone();
    for member in members
        .iter()
        .filter(|member| !member.is_own(&state.own.user_id, state.own.own_device_id()))
    {
        let first_seen = *state
            .member_first_seen
            .entry(member.identity.clone())
            .or_insert(now_ms);
        let has_key = state
            .latest_keys
            .keys()
            .any(|(identity, _)| *identity == member.identity);
        if has_key
            || now_ms.saturating_sub(first_seen) < SILENT_MEMBER_REPORT_MS
            || !state.silent_reported.insert(member.identity.clone())
        {
            continue;
        }
        tracing::warn!(
            reported = true,
            user_id = %member.user_id,
            device_id = ?member.device_id,
            mode = ?member.mode,
            waiting_ms = now_ms.saturating_sub(first_seen),
            pending_keys = state.pending_keys.len(),
            "no call media key has arrived from a member in the call"
        );
    }
}

fn unresolved_reason(pending: &PendingKey, members: &[CallMember]) -> &'static str {
    let mut devices = members
        .iter()
        .filter(|member| {
            member.user_id == pending.sender
                && member.device_id.as_deref() == Some(pending.device.as_ref())
        })
        .peekable();
    if devices.peek().is_none() {
        return "no membership for the sending device";
    }
    let Some(member) = devices.find(|member| {
        member.mode != CallMode::Matrix2
            || (member.member_id.is_some() && member.member_id == pending.key.member_id)
    }) else {
        return "the member id does not match the sticky membership";
    };
    if member_service(member).is_none() {
        return "the member has no focus";
    }
    "unknown"
}

#[derive(Clone)]
struct KeySink {
    host: Host,
    room_id: OwnedRoomId,
    state: Arc<parking_lot::Mutex<State>>,
}

fn cross_signed_device(
    sink: &KeySink,
    sender: &OwnedUserId,
    encryption: &matrix_sdk::deserialized_responses::EncryptionInfo,
) -> Option<OwnedDeviceId> {
    let device = sticky::cross_signed_sender_device(encryption);
    if device.is_none() {
        tracing::warn!(
            reported = true,
            sender = %sender,
            verification = ?encryption.verification_state,
            "ignoring a call media key from a device that is unknown or not cross-signed"
        );
    }
    let unsigned =
        sticky::unsigned_sender_device(encryption).filter(|_| encryption.sender == *sender);
    let mut state = sink.state.lock();
    let changed = match (&device, unsigned) {
        (Some(device), _) => state
            .unverified_devices
            .remove(&(sender.clone(), device.clone())),
        (None, Some(unsigned)) => state.unverified_devices.insert((sender.clone(), unsigned)),
        (None, None) => false,
    };
    if changed {
        emit_members(&sink.host, &sink.room_id, &mut state);
    }
    device
}

fn receive_call_key(
    sink: KeySink,
    sender: OwnedUserId,
    key: Option<ReceivedKey>,
    encryption: Option<matrix_sdk::deserialized_responses::EncryptionInfo>,
) {
    let Some(key) = key else {
        tracing::warn!(
            reported = true,
            sender = %sender,
            "ignoring an unusable call media key"
        );
        return;
    };
    if sink.state.lock().own.mode != key.mode {
        return;
    }
    tracing::debug!(
        sender = %sender,
        index = key.index,
        "received a call media key"
    );
    let Some(encryption) = encryption else {
        tracing::warn!(
            reported = true,
            sender = %sender,
            "ignoring a call media key sent in clear"
        );
        return;
    };
    let Some(device) = cross_signed_device(&sink, &sender, &encryption) else {
        return;
    };
    let KeySink {
        host,
        room_id,
        state,
    } = sink;
    if encryption.sender != sender
        || key
            .claimed_device_id
            .as_ref()
            .is_some_and(|claimed| claimed != device.as_str())
    {
        tracing::warn!(
            reported = true,
            sender = %sender,
            %device,
            claimed = ?key.claimed_device_id,
            "ignoring a call media key whose claimed device is not the sender"
        );
        return;
    }
    let mut state = state.lock();
    if state.pending_keys.len() >= 256 {
        let dropped = state.pending_keys.remove(0);
        tracing::warn!(
            sender = %dropped.sender,
            device = %dropped.device,
            "dropping a call media key whose member never resolved"
        );
    }
    state.pending_keys.push(PendingKey {
        sender,
        device,
        key,
        received: crate::now_ms(),
        reported: false,
    });
    emit_pending(&host, &room_id, &mut state);
}

fn watch_keys(
    host: &Host,
    client: &Client,
    room_id: OwnedRoomId,
    state: Arc<parking_lot::Mutex<State>>,
) -> Vec<EventHandlerDropGuard> {
    let sink = KeySink {
        host: host.clone(),
        room_id,
        state,
    };
    let legacy_sink = sink.clone();
    let legacy = client.add_event_handler(
        move |event: keys::ToDeviceCallEncryptionKeysEvent,
              encryption: Option<matrix_sdk::deserialized_responses::EncryptionInfo>| {
            let sink = legacy_sink.clone();
            async move {
                if event.content.room_id == sink.room_id {
                    let key = ReceivedKey::legacy(&event.content);
                    receive_call_key(sink, event.sender, key, encryption);
                }
            }
        },
    );
    let matrix2 = client.add_event_handler(
        move |event: keys::ToDeviceRtcEncryptionKeyEvent,
              encryption: Option<matrix_sdk::deserialized_responses::EncryptionInfo>| {
            let sink = sink.clone();
            async move {
                if event.content.room_id == sink.room_id {
                    let key = ReceivedKey::matrix2(event.content);
                    receive_call_key(sink, event.sender, key, encryption);
                }
            }
        },
    );
    vec![
        client.event_handler_drop_guard(legacy),
        client.event_handler_drop_guard(matrix2),
    ]
}

fn watch_members(
    client: &Client,
    room_id: &OwnedRoomId,
    wake: Arc<Notify>,
) -> EventHandlerDropGuard {
    let handle = client.add_room_event_handler(
        room_id,
        move |_: ruma::serde::Raw<ruma::events::call::member::SyncCallMemberEvent>| {
            let wake = wake.clone();
            async move { wake.notify_one() }
        },
    );
    client.event_handler_drop_guard(handle)
}

fn watch_reactions(
    host: &Host,
    client: &Client,
    room_id: &OwnedRoomId,
    state: Arc<parking_lot::Mutex<State>>,
) -> EventHandlerDropGuard {
    let host = host.clone();
    let handle =
        client.add_room_event_handler(room_id, move |event: reactions::SyncCallReactionEvent| {
            let host = host.clone();
            let state = state.clone();
            async move {
                let Some(event) = event.as_original() else {
                    return;
                };
                let sent = u64::from(event.origin_server_ts.get());
                if crate::now_ms().saturating_sub(sent) > reactions::MAX_AGE_MS {
                    return;
                }
                let accepted =
                    reactions::accept(&state.lock().members, &event.sender, &event.content);
                if let Some(reactions::AcceptedReaction {
                    identity,
                    emoji,
                    sound,
                }) = accepted
                {
                    host.emit(CallEvent::Reaction {
                        identity,
                        emoji,
                        name: event.content.name.clone(),
                        sound,
                    });
                }
            }
        });
    client.event_handler_drop_guard(handle)
}

fn watch_redactions(
    client: &Client,
    room_id: &OwnedRoomId,
    state: Arc<parking_lot::Mutex<State>>,
    wake: Arc<Notify>,
) -> EventHandlerDropGuard {
    let handle = client.add_room_event_handler(
        room_id,
        move |event: ruma::events::room::redaction::SyncRoomRedactionEvent, room: Room| {
            let state = state.clone();
            let wake = wake.clone();
            async move {
                if let Some(event_id) =
                    event.redacts(&room.clone_info().room_version_rules_or_default().redaction)
                {
                    {
                        let mut state = state.lock();
                        state.removed |= state.own.event_id.as_deref() == Some(event_id);
                        state.sticky.redact(event_id.as_str(), crate::now_ms());
                    }
                    wake.notify_one();
                }
            }
        },
    );
    client.event_handler_drop_guard(handle)
}

struct UpdateContext {
    host: Host,
    room: Room,
    state: Arc<parking_lot::Mutex<State>>,
    wake: Arc<Notify>,
    delay: Arc<Mutex<DelayState>>,
    encrypted: bool,
}

struct StickyWatch<T> {
    receiver: tokio::sync::broadcast::Receiver<T>,
    open: bool,
}

impl<T: Clone> StickyWatch<T> {
    async fn changed(&mut self) {
        let update = self.receiver.recv().await;
        self.open = !matches!(update, Err(RecvError::Closed));
    }
}

impl UpdateContext {
    async fn wait_for_change<T: Clone>(
        &self,
        sync: &mut Option<sticky::StickySync>,
        watch: &mut StickyWatch<T>,
        interval: Duration,
    ) {
        let Some(sync) = sync.as_mut() else {
            tokio::select! {
                () = matrix_sdk::sleep::sleep(interval) => {}
                () = self.wake.notified() => {}
                () = watch.changed(), if watch.open => {}
            }
            return;
        };
        let synced = tokio::select! {
            synced = sync.sync(&self.room, interval) => Some(synced),
            () = self.wake.notified() => None,
            () = watch.changed(), if watch.open => None,
        };
        match synced {
            Some(Ok(events)) => {
                let encrypted = room_slot::may_be_encrypted(&self.room).await;
                let mut state = self.state.lock();
                for event in events {
                    event.apply(&mut state.sticky, encrypted, crate::now_ms());
                }
            }
            Some(Err(_)) => {
                self.host.emit(CallEvent::SignalingError {
                    stage: SignalingStage::Sync,
                    fatal: false,
                });
                matrix_sdk::sleep::sleep(UPDATE_INTERVAL).await;
            }
            None => {}
        }
    }

    async fn apply_live_events(&self) {
        let encrypted = room_slot::may_be_encrypted(&self.room).await;
        let mut state = self.state.lock();
        for event in sticky::live_events(&self.room) {
            event.apply(&mut state.sticky, encrypted, crate::now_ms());
        }
    }

    async fn encryption_changed(&self) -> bool {
        room_slot::is_encrypted(&self.room)
            .await
            .is_some_and(|encrypted| encrypted != self.state.lock().distributor.is_some())
    }

    fn terminate_membership(&self) {
        self.host.leave_then_emit(CallEvent::SignalingError {
            stage: SignalingStage::Membership,
            fatal: true,
        });
    }

    async fn renew_membership(
        &self,
        renewed: &mut u64,
        delay_roster: &mut HashSet<(OwnedUserId, Option<OwnedDeviceId>, Option<String>)>,
        absent: bool,
    ) {
        let (own, intent, roster_changed) = {
            let state = self.state.lock();
            let roster: HashSet<_> = state
                .members
                .iter()
                .map(|member| {
                    (
                        member.user_id.clone(),
                        member.device_id.clone(),
                        member.member_id.clone(),
                    )
                })
                .collect();
            let changed = roster != *delay_roster;
            *delay_roster = roster;
            (state.own.clone(), state.intent, changed)
        };
        if absent && matches!(*self.delay.lock().await, DelayState::Lost) {
            self.terminate_membership();
            return;
        }
        hangup::restore(&self.room, &own, &self.delay).await;
        let mut refresh_delay = self.encrypted && own.mode == CallMode::Matrix2 && roster_changed;
        let renew_interval = if own.mode == CallMode::Matrix2 {
            STICKY_RENEW_INTERVAL_MS
        } else {
            RENEW_INTERVAL_MS
        };
        if absent || crate::now_ms().saturating_sub(*renewed) >= renew_interval {
            match hangup::protect_membership_renewal(&self.room.client(), &self.delay).await {
                Postponed::Gone => {
                    self.terminate_membership();
                    return;
                }
                Postponed::Unreachable => return,
                Postponed::Restarted => {}
            }
            match publish_membership(&self.room, &own, intent).await {
                Ok(_) => {
                    *renewed = crate::now_ms();
                    refresh_delay |= self.encrypted && own.mode == CallMode::Matrix2;
                }
                Err(error) => {
                    tracing::warn!(?error, absent, "could not publish the call membership");
                }
            }
        }
        if refresh_delay {
            drop(spawn(hangup::refresh_encrypted(
                self.room.clone(),
                own,
                self.delay.clone(),
            )));
        }
    }

    async fn run(self, mut sync: Option<sticky::StickySync>) {
        let mut renewed = crate::now_ms();
        let mut delay_roster = HashSet::new();
        let mut watch = StickyWatch {
            receiver: self.room.sticky_events().subscribe(),
            open: true,
        };
        loop {
            let interval = {
                let due = self.state.lock().rotation_due_ms;
                due.map_or(UPDATE_INTERVAL, |due| {
                    UPDATE_INTERVAL.min(Duration::from_millis(
                        due.saturating_sub(crate::now_ms()).max(100),
                    ))
                })
            };
            self.wait_for_change(&mut sync, &mut watch, interval).await;
            self.apply_live_events().await;
            if !self.host.is_current() {
                return;
            }
            if self.encryption_changed().await {
                self.terminate_membership();
                return;
            }
            let refreshed = refresh(&self.host, &self.room, &self.state).await;
            let absent = match refreshed {
                Refreshed::Current => false,
                Refreshed::Absent => true,
                Refreshed::Ended => {
                    self.terminate_membership();
                    return;
                }
                Refreshed::SlotClosed | Refreshed::Removed => {
                    self.host.leave_then_emit(CallEvent::Ended);
                    return;
                }
            };
            self.renew_membership(&mut renewed, &mut delay_roster, absent)
                .await;
        }
    }
}

#[cfg(test)]
#[path = "runtime_tests.rs"]
pub(crate) mod tests;
