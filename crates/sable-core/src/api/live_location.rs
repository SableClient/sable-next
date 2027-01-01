use matrix_sdk::ruma::OwnedRoomId;
use sable_macros::rpc;

use crate::SignedIn;
use crate::live_location::Fix;
use crate::protocol::RpcError;

pub use crate::live_location::SubscribeOk;

domain! {
    start,
    update,
    stop,
    subscribe,
}

/// Replaces the share this device already has in the room. Needs `sticky_events` server support.
#[rpc(foreground)]
async fn start(
    session: &SignedIn,
    room_id: OwnedRoomId,
    /// Carries the accuracy as `;u=<metres>`.
    geo_uri: String,
    measured_at: u64,
    duration_ms: u32,
) -> Result<(), RpcError> {
    let fix = Fix::new(geo_uri, measured_at)?;
    session.start_live_location(room_id, fix, duration_ms).await
}

/// Meant for every position the device reports: the core decides which ones are sent.
/// Answers `false` once the share is over, and the device can stop measuring.
#[rpc]
fn update(
    session: &SignedIn,
    room_id: OwnedRoomId,
    geo_uri: String,
    measured_at: u64,
) -> Result<bool, RpcError> {
    Fix::new(geo_uri, measured_at).map(|fix| session.update_live_location(&room_id, fix))
}

#[rpc(foreground)]
async fn stop(session: &SignedIn, room_id: OwnedRoomId) -> Result<(), RpcError> {
    session.stop_live_location(&room_id).await
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe(session: &SignedIn, room_id: OwnedRoomId) -> Result<SubscribeOk, RpcError> {
    session.subscribe_live_locations(&room_id).await
}
