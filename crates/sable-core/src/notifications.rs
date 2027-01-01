pub mod badge;
#[cfg(not(target_family = "wasm"))]
mod cold;
mod device_activity;
mod media;
#[cfg(not(target_family = "wasm"))]
mod push_cache;
mod pusher;
#[cfg(not(target_family = "wasm"))]
mod session;
mod view;

#[cfg(not(target_family = "wasm"))]
pub use cold::{
    ColdPush, PushClient, cold_push_store_dir, decrypt_cold_push, restore_push_client,
    settle_refreshes, sync_on_push,
};
pub(crate) use device_activity::set_device_activity;
#[cfg(not(target_family = "wasm"))]
pub(crate) use media::clear_push_media;
#[cfg(not(target_family = "wasm"))]
pub use media::{PUSH_MEDIA_TIMEOUT, PushImage, PushMedia};
pub use media::{push_preview, push_preview_parts, push_sender_name};
#[cfg(not(target_family = "wasm"))]
pub use push_cache::evict as evict_push_cache;
#[cfg(not(target_family = "wasm"))]
pub(crate) use pusher::GATEWAY_PATH;
pub(crate) use pusher::{gateway, pusher_display_name};
pub use pusher::{remove_pusher, set_email_pusher, set_pusher};
#[cfg(not(target_family = "wasm"))]
pub use session::{
    PushSession, SentProfile, SentReply, cold_push_active_elsewhere, cold_push_session,
    fetch_cold_push_event,
};
pub use view::{
    NOISY_KEY, every_encrypted_event_pushed, fetch_push_event, is_backfill, is_read, notifies,
    uses_direct_push_rules,
};
pub(crate) use view::{
    fetched_notification, invite_notification, is_accepted_invite, is_alertable_kind,
    raw_is_encrypted, synced_notification,
};

#[cfg(test)]
mod tests;
use crate::protocol::WebPushKeys;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[sable_macros::wire]
pub struct PusherView {
    pub pushkey: String,
    pub app_id: String,
    /// The gateway's `_matrix/push/v1/notify`.
    pub url: String,
    pub device_display_name: String,
    /// Web push delivery, as `UnifiedPush` and a browser use: `pushkey` is then
    /// the `p256dh` and the gateway encrypts to these.
    pub web_push: Option<WebPushKeys>,
    pub event_id_only: bool,
    /// False replaces any pusher already holding this key.
    pub append: bool,
}
