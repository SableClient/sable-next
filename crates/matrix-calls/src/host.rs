use std::sync::Arc;

use matrix_sdk::ruma::OwnedUserId;
use matrix_sdk::{BoxFuture, SendOutsideWasm, SyncOutsideWasm};

/// What a call needs from the app it runs in.
pub trait CallHost: SendOutsideWasm + SyncOutsideWasm {
    /// Whether the account that joined the call is still signed in.
    fn is_current(&self) -> bool;
    fn emit(&self, event: CallEvent);
    /// Leaves the call, then emits `event`.
    fn leave_then_emit(&self, event: CallEvent);
    /// Runs `work` unless the account signs out first.
    fn spawn(&self, work: BoxFuture<'static, ()>);
    /// A client for servers other than the homeserver.
    fn http_client(&self) -> Option<matrix_sdk::reqwest::Client>;
}

pub(crate) type Host = Arc<dyn CallHost>;

#[derive(Debug, Clone)]
pub enum CallEvent {
    Members(Vec<Participant>),
    Backends {
        revision: u64,
        publisher_id: String,
        backends: Vec<Backend>,
    },
    EncryptionKey {
        identity: String,
        backend_id: Option<String>,
        key_index: u8,
        /// Base64.
        key: String,
        own: bool,
    },
    Reaction {
        identity: String,
        emoji: String,
        name: String,
        sound: Option<String>,
    },
    SignalingError {
        stage: SignalingStage,
        fatal: bool,
    },
    Ended,
}

/// Someone in the call, as the app should show them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Participant {
    pub user_id: OwnedUserId,
    pub device_id: String,
    pub identity: String,
    pub alternate_identity: Option<String>,
    pub backend_id: Option<String>,
    pub joined_ts: u64,
    pub screen_sharing: bool,
    pub deafened: bool,
    pub unverified_device: bool,
}

/// An SFU room to connect to.
#[derive(Debug, Clone)]
pub struct Backend {
    pub id: String,
    pub url: String,
    pub jwt: String,
    pub identity: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignalingStage {
    Membership,
    Sync,
    Provision,
}
