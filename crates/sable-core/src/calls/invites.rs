use std::time::Duration;

pub(super) use sable_model::rtc_invites::{Invitations, Invite};
use serde_json::{Value, json};

use crate::protocol::CallIntent;

pub(super) const LIFETIME_MS: u64 = 90_000;
pub(super) const STICKY_MS: u64 = 300_000;

const MAX_STICKY_MS: u64 = 3_600_000;

/// Replacing a sticky event has to stick for as long as the event it replaces.
pub(super) fn sticky_duration(event: &Value) -> Duration {
    let duration = event
        .get("sticky")
        .or_else(|| event.get("msc4354_sticky"))
        .and_then(|sticky| sticky.get("duration_ms")?.as_u64())
        .unwrap_or(STICKY_MS);
    Duration::from_millis(duration.clamp(STICKY_MS, MAX_STICKY_MS))
}

pub(super) fn withdrawal(slot: &str) -> Value {
    json!({"msc4354_sticky_key": slot, "sticky_key": slot})
}

pub(super) fn content(
    slot: &str,
    direct: bool,
    users: &[String],
    membership: &str,
    intent: Option<CallIntent>,
) -> Value {
    let mentions = if direct {
        json!({"user_ids": users})
    } else {
        json!({"room": true})
    };
    let mut content = json!({
        "slot_id": slot, "sender_ts": crate::now_ms(), "lifetime": LIFETIME_MS,
        "m.mentions": mentions,
        "msc4354_sticky_key": slot,
        "sticky_key": slot,
        "notification_type": if direct { "ring" } else { "notification" },
        "m.relates_to": {"rel_type":"m.reference", "event_id":membership},
        "m.text": [{"body":"Call started"}],
    });
    // Element shows a call as video unless its notification says otherwise.
    if let (Some(intent), Some(fields)) = (intent, content.as_object_mut()) {
        fields.insert("m.call.intent".to_owned(), json!(intent));
    }
    content
}
