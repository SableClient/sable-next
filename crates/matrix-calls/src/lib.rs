//! `MatrixRTC` calls: memberships, media encryption keys, invites and SFU access, in both the
//! legacy and the Matrix 2.0 form. Without the `sdk` feature, only reading slots and invites
//! from raw events is left.

pub mod invites;
pub mod slot;

#[cfg(feature = "sdk")]
pub mod announce;
#[cfg(feature = "sdk")]
mod content;
#[cfg(feature = "sdk")]
mod discover;
#[cfg(feature = "sdk")]
mod hangup;
#[cfg(feature = "sdk")]
mod host;
#[cfg(feature = "sdk")]
pub mod incoming;
#[cfg(feature = "sdk")]
mod invite_content;
#[cfg(feature = "sdk")]
mod keys;
#[cfg(feature = "sdk")]
pub mod membership;
#[cfg(feature = "sdk")]
pub mod notify;
#[cfg(feature = "sdk")]
mod reactions;
#[cfg(feature = "sdk")]
pub mod room_slot;
#[cfg(feature = "sdk")]
pub mod roster;
#[cfg(feature = "sdk")]
mod runtime;
#[cfg(feature = "sdk")]
pub mod sfu;
#[cfg(feature = "sdk")]
pub mod sticky;
#[cfg(feature = "sdk")]
pub mod transport;

#[cfg(all(test, feature = "sdk"))]
mod test_support;

#[cfg(feature = "sdk")]
pub use discover::sticky_call_has_focus;
#[cfg(feature = "sdk")]
pub use host::{Backend, CallEvent, CallHost, Participant, SignalingStage};
#[cfg(feature = "sdk")]
pub use runtime::{
    Call, CallHandle, JoinError, JoinOptions, Joined, ModeReason, OwnUpdate, PendingCall,
    ReactionError, join,
};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum CallMode {
    Compatibility,
    #[serde(rename = "matrix_2")]
    Matrix2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum CallIntent {
    Audio,
    Video,
}

#[cfg(feature = "sdk")]
#[must_use]
pub fn now_ms() -> u64 {
    ruma::MilliSecondsSinceUnixEpoch::now().get().into()
}
