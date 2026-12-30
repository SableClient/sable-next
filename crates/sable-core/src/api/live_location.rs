use std::future::ready;

use matrix_sdk::ruma::OwnedRoomId;
use serde::Serialize;

use super::SessionHandler;
use crate::SignedIn;
use crate::live_location::Fix;
use crate::protocol::{LiveLocationView, RpcError, SubscriptionId};

domain! {
    start,
    update,
    stop,
    subscribe,
}

/// Replaces the share this device already has in the room. Needs `sticky_events` server support.
#[sable_macros::wire(params)]
pub struct StartParams {
    pub room_id: OwnedRoomId,
    /// Carries the accuracy as `;u=<metres>`.
    pub geo_uri: String,
    pub measured_at: u64,
    pub duration_ms: u32,
}

impl SessionHandler for StartParams {
    type Ok = ();
    const FOREGROUND: bool = true;

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        let fix = Fix::new(self.geo_uri, self.measured_at)?;
        session
            .start_live_location(self.room_id, fix, self.duration_ms)
            .await
    }
}

/// Meant for every position the device reports: the core decides which ones are sent.
/// Answers `false` once the share is over, and the device can stop measuring.
#[sable_macros::wire(params)]
pub struct UpdateParams {
    pub room_id: OwnedRoomId,
    pub geo_uri: String,
    pub measured_at: u64,
}

impl SessionHandler for UpdateParams {
    type Ok = bool;

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<bool, RpcError>> {
        ready(
            Fix::new(self.geo_uri, self.measured_at)
                .map(|fix| session.update_live_location(&self.room_id, fix)),
        )
    }
}

#[sable_macros::wire(params)]
pub struct StopParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for StopParams {
    type Ok = ();
    const FOREGROUND: bool = true;

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.stop_live_location(&self.room_id).await
    }
}

/// Closed with `timeline.unsubscribe`.
#[sable_macros::wire(params)]
pub struct SubscribeParams {
    pub room_id: OwnedRoomId,
}

/// Later changes arrive as `live_locations_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeOk {
    pub subscription: SubscriptionId,
    pub shares: Vec<LiveLocationView>,
}

impl SessionHandler for SubscribeParams {
    type Ok = SubscribeOk;

    async fn run(self, session: &SignedIn) -> Result<SubscribeOk, RpcError> {
        session.subscribe_live_locations(&self.room_id).await
    }
}
