//! Live location shares carried by sticky events (MSC4354): each device keeps one
//! event per room up to date, and it expires by itself if the device goes away.

use std::sync::Arc;
use std::time::Duration;

use futures_util::future::join_all;
use matrix_sdk::config::RequestConfig;
use matrix_sdk::executor::spawn;
use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk::ruma::events::location::LocationContent;
use matrix_sdk::{Room, RoomState};
use matrix_sdk_base::sticky::{StickyEvent, StickyEventsUpdate};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Mutex, broadcast, watch};
use web_time::Instant;

use crate::api::live_location::SubscribeOk;
use crate::calls::sticky::authenticated_sender_device;
use crate::protocol::{CoreEvent, LiveLocationView, RpcCode, RpcError, SubscriptionId};
use crate::subscriptions::due;
use crate::tasks::JoinHandleExt;
use crate::view::{geo_accuracy, geo_coordinates};
use crate::view_task::Deadline;
use crate::{ResultExt, SignedIn, Task, now_ms};

pub(crate) const EVENT_TYPE: &str = "moe.sable.live_location";

/// Must stay the same for every event of a share: the map keeps the event that expires last.
const STICKY_DURATION: Duration = Duration::from_mins(10);
const MIN_INTERVAL: Duration = Duration::from_secs(30);
/// The homeserver cannot tell an encrypted position from a message, so each one is pushed.
const ENCRYPTED_MIN_INTERVAL: Duration = Duration::from_mins(1);
const REFRESH_INTERVAL: Duration = Duration::from_mins(5);
const MIN_DISTANCE_METERS: f64 = 20.0;
/// The longest share offered. A longer one overflows the timers of a browser.
const MAX_DURATION_MS: u64 = 8 * 60 * 60 * 1000;

#[derive(Serialize, Deserialize)]
struct ShareContent {
    started_ts: u64,
    timeout: u64,
    #[serde(rename = "org.matrix.msc3488.location")]
    location: LocationContent,
    #[serde(rename = "org.matrix.msc3488.ts")]
    ts: u64,
}

impl ShareContent {
    const fn ends_at(&self) -> u64 {
        self.started_ts.saturating_add(self.timeout)
    }
}

/// Without a share, only the sticky key is left, which removes the entry (MSC4354).
#[derive(Serialize)]
struct StickyContent<'a> {
    msc4354_sticky_key: &'a str,
    sticky_key: &'a str,
    #[serde(flatten)]
    share: Option<&'a ShareContent>,
}

#[derive(Debug, Clone)]
pub(crate) struct Fix {
    geo_uri: String,
    measured_at: u64,
}

impl Fix {
    pub(crate) fn new(geo_uri: String, measured_at: u64) -> Result<Self, RpcError> {
        if geo_coordinates(&geo_uri).is_none() {
            return Err(RpcCode::InvalidLocation.into());
        }
        Ok(Self {
            geo_uri,
            measured_at,
        })
    }
}

pub(crate) struct ActiveShare {
    fixes: watch::Sender<Fix>,
    _task: Task,
}

/// Equirectangular approximation, close enough below a few kilometres.
fn distance_meters(from: (f64, f64), to: (f64, f64)) -> f64 {
    let x = (to.1 - from.1).to_radians() * f64::midpoint(from.0, to.0).to_radians().cos();
    let y = (to.0 - from.0).to_radians();
    x.hypot(y) * 6_371_000.0
}

/// A move smaller than the accuracy of the new position may only be noise.
fn worth_sending(from: &str, to: &str) -> bool {
    let accuracy = geo_accuracy(to);
    let sharper = geo_accuracy(from)
        .zip(accuracy)
        .is_some_and(|(from, to)| to < from / 2.0);
    let threshold = accuracy.unwrap_or_default().max(MIN_DISTANCE_METERS);
    sharper
        || geo_coordinates(from)
            .zip(geo_coordinates(to))
            .is_some_and(|(from, to)| distance_meters(from, to) >= threshold)
}

async fn send(room: &Room, share: Option<&ShareContent>) -> Result<(), matrix_sdk::Error> {
    if room.latest_encryption_state().await?.is_unknown() {
        return Err(matrix_sdk::Error::InsufficientData);
    }
    let device_id = room
        .client()
        .device_id()
        .ok_or(matrix_sdk::Error::AuthenticationRequired)?
        .to_owned();
    let content = serde_json::to_value(StickyContent {
        msc4354_sticky_key: device_id.as_str(),
        sticky_key: device_id.as_str(),
        share,
    })?;
    room.send_raw(EVENT_TYPE, content)
        .with_sticky_duration(STICKY_DURATION)
        .with_request_config(RequestConfig::short_retry())
        .await?;
    Ok(())
}

fn view(room: &Room, event: &StickyEvent, encrypted: bool, now: u64) -> Option<LiveLocationView> {
    if event.key.event_type.to_string() != EVENT_TYPE {
        return None;
    }
    // The homeserver could forge an event that is not encrypted.
    if encrypted {
        let device =
            authenticated_sender_device(event.encryption_info()?, event.key.sender.as_str())?;
        if device.as_str() != event.key.sticky_key {
            return None;
        }
    }
    let content: ShareContent = event.raw().get_field("content").ok()??;
    let ends_at = content.ends_at().min(now.saturating_add(MAX_DURATION_MS));
    if ends_at <= now {
        return None;
    }
    let (latitude, longitude) = geo_coordinates(&content.location.uri)?;
    let client = room.client();
    let this_device = event.key.sender == room.own_user_id()
        && client
            .device_id()
            .is_some_and(|device| device.as_str() == event.key.sticky_key);
    Some(LiveLocationView {
        user_id: event.key.sender.clone(),
        device_id: event.key.sticky_key.clone(),
        latitude,
        longitude,
        accuracy: geo_accuracy(&content.location.uri),
        started_at: content.started_ts,
        ends_at,
        updated_at: content.ts.min(now),
        this_device,
    })
}

impl SignedIn {
    pub(crate) async fn start_live_location(
        &self,
        room_id: OwnedRoomId,
        fix: Fix,
        duration_ms: u32,
    ) -> Result<(), RpcError> {
        const LABEL: &str = "start_live_location";
        let room = self.room(&room_id)?;
        if !room
            .client()
            .supports_sticky_events()
            .await
            .or_failed(self.core(), LABEL)?
        {
            return Err(RpcCode::Unsupported.into());
        }

        let content = ShareContent {
            started_ts: now_ms(),
            timeout: duration_ms.into(),
            location: LocationContent::new(fix.geo_uri.clone()),
            ts: fix.measured_at,
        };
        // Held while sending, so a stop is always the last event of its share.
        let order = self.live_share_order(&room_id);
        let _sending = order.lock().await;
        send(&room, Some(&content))
            .await
            .or_failed(self.core(), LABEL)?;

        let (sender, fixes) = watch::channel(fix);
        let session = self.clone();
        let task = spawn(async move {
            session
                .until_ended(keep_sharing(&session, &room, content, fixes))
                .await;
        })
        .abort_on_drop();
        self.state().live_shares.lock().insert(
            room_id,
            ActiveShare {
                fixes: sender,
                _task: task,
            },
        );
        Ok(())
    }

    /// `false` once this device no longer shares its location in the room.
    pub(crate) fn update_live_location(&self, room_id: &OwnedRoomId, fix: Fix) -> bool {
        self.state()
            .live_shares
            .lock()
            .get(room_id)
            .is_some_and(|share| share.fixes.send(fix).is_ok())
    }

    /// Also ends a share this device started before a restart.
    pub(crate) async fn stop_live_location(&self, room_id: &OwnedRoomId) -> Result<(), RpcError> {
        let room = self.room(room_id)?;
        let order = self.live_share_order(room_id);
        let _sending = order.lock().await;
        self.state().live_shares.lock().remove(room_id);
        send(&room, None)
            .await
            .or_failed(self.core(), "stop_live_location")
    }

    pub(crate) async fn end_live_locations(&self) {
        let shares = std::mem::take(&mut *self.state().live_shares.lock());
        join_all(shares.into_keys().map(|room_id| async move {
            if let Err(error) = self.stop_live_location(&room_id).await {
                tracing::warn!(?error, "live location not stopped on session end");
            }
        }))
        .await;
    }

    fn live_share_order(&self, room_id: &OwnedRoomId) -> Arc<Mutex<()>> {
        self.state()
            .live_share_orders
            .lock()
            .entry(room_id.clone())
            .or_default()
            .clone()
    }

    pub(crate) async fn subscribe_live_locations(
        &self,
        room_id: &OwnedRoomId,
    ) -> Result<SubscribeOk, RpcError> {
        let room = self.room(room_id)?;
        let updates = room.sticky_events().subscribe();
        let subscription = self.core().allocate_subscription();
        let shares = self.live_locations(&room).await;
        let shown = shares.clone();
        self.register_view(subscription, |session| async move {
            run_view(&session, &room, subscription, updates, shown).await;
        })?;
        Ok(SubscribeOk {
            subscription,
            shares,
        })
    }

    async fn live_locations(&self, room: &Room) -> Vec<LiveLocationView> {
        let encrypted = self.core().room_is_encrypted(room).await.unwrap_or(true);
        let now = now_ms();
        let mut shares: Vec<_> = room
            .sticky_events()
            .live()
            .iter()
            .filter_map(|event| view(room, event, encrypted, now))
            .collect();
        shares.sort_by(|a, b| {
            (a.started_at, &a.user_id, &a.device_id).cmp(&(b.started_at, &b.user_id, &b.device_id))
        });
        shares
    }
}

async fn keep_sharing(
    session: &SignedIn,
    room: &Room,
    mut content: ShareContent,
    mut fixes: watch::Receiver<Fix>,
) {
    let order = session.live_share_order(&room.room_id().to_owned());
    let mut attempted_at = Instant::now();
    let mut failed = false;
    loop {
        let remaining = Duration::from_millis(content.ends_at().saturating_sub(now_ms()));
        if remaining.is_zero() {
            break;
        }
        let fix = fixes.borrow_and_update().clone();
        let interval = if failed || worth_sending(&content.location.uri, &fix.geo_uri) {
            if room.encryption_state().is_encrypted() {
                ENCRYPTED_MIN_INTERVAL
            } else {
                MIN_INTERVAL
            }
        } else {
            REFRESH_INTERVAL
        };
        let wait = interval.saturating_sub(attempted_at.elapsed());
        if !wait.is_zero() {
            tokio::select! {
                () = due(Some(wait.min(remaining))) => {}
                changed = fixes.changed() => if changed.is_err() {
                    return;
                },
            }
            continue;
        }

        content.location.uri = fix.geo_uri;
        content.ts = fix.measured_at;
        let sending = order.lock().await;
        let sent = send(room, Some(&content)).await;
        drop(sending);
        attempted_at = Instant::now();
        failed = sent.is_err();
        if let Err(error) = sent {
            tracing::warn!(?error, "live location update not sent");
            if room.state() != RoomState::Joined {
                break;
            }
        }
    }

    let _sending = order.lock().await;
    if room.state() == RoomState::Joined
        && let Err(error) = send(room, None).await
    {
        tracing::warn!(?error, "live location end not sent");
    }
    // Drops this very task, so nothing may be awaited after it.
    session.state().live_shares.lock().remove(room.room_id());
}

async fn run_view(
    session: &SignedIn,
    room: &Room,
    subscription: SubscriptionId,
    mut updates: broadcast::Receiver<StickyEventsUpdate>,
    mut shown: Vec<LiveLocationView>,
) {
    loop {
        let next_end = shown
            .iter()
            .map(|share| share.ends_at)
            .min()
            .map_or_else(Deadline::default, |ends_at| {
                Deadline::at(Duration::from_millis(ends_at.saturating_sub(now_ms())))
            });
        tokio::select! {
            update = updates.recv() => if matches!(update, Err(RecvError::Closed)) {
                return;
            },
            () = next_end.due() => {}
        }
        let shares = session.live_locations(room).await;
        if shares != shown {
            shown.clone_from(&shares);
            session.emit_if_current(CoreEvent::LiveLocationsView {
                subscription,
                shares,
            });
        }
    }
}

#[cfg(test)]
#[path = "live_location_tests.rs"]
mod tests;
