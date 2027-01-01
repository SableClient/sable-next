use std::time::Duration;

pub use matrix_sdk::ruma::events::rtc::notification::{
    NotificationType, RtcNotificationEventContent,
};
use matrix_sdk::ruma::events::{Mentions, relation::Reference};
use matrix_sdk::ruma::{EventId, MilliSecondsSinceUnixEpoch, OwnedUserId};

use sha2::{Digest, Sha256};

use crate::CallIntent;

pub const NOTIFICATION_EVENT_TYPE: &str = "org.matrix.msc4075.rtc.notification";
pub const DECLINE_EVENT_TYPE: &str = "org.matrix.msc4310.rtc.decline";
const DEFAULT_LIFETIME_MS: u64 = 30_000;
const ANNOUNCEMENT_FALLBACK_TEXT: &str = "Call started";

#[must_use]
pub fn system_call_uuid(user_id: &str, room_id: &str, event_id: &str) -> String {
    let digest = Sha256::digest(format!("{user_id}\0{room_id}\0{event_id}"));
    let mut id = digest
        .iter()
        .take(16)
        .fold(0_u128, |id, byte| (id << 8) | u128::from(*byte));
    id = (id & !(0xf << 76)) | (0x8 << 76);
    id = (id & !(0x3 << 62)) | (0x2 << 62);
    format!(
        "{:08X}-{:04X}-{:04X}-{:04X}-{:012X}",
        id >> 96,
        (id >> 80) & 0xffff,
        (id >> 64) & 0xffff,
        (id >> 48) & 0xffff,
        id & 0xffff_ffff_ffff
    )
}

pub fn notification_content(
    membership_event_id: &EventId,
    kind: NotificationType,
    ring: &[OwnedUserId],
    intent: Option<CallIntent>,
) -> RtcNotificationEventContent {
    let mut content = RtcNotificationEventContent::new(
        MilliSecondsSinceUnixEpoch::now(),
        Duration::from_millis(super::invite_content::LIFETIME_MS),
        kind,
    );
    let mut mentions = Mentions::with_room_mention();
    mentions.user_ids = ring.iter().cloned().collect();
    content.mentions = Some(mentions);
    content.call_intent = intent.map(Into::into);
    content.relates_to = Some(Reference::new(membership_event_id.to_owned()));
    content
}

pub fn announcement(
    membership_event_id: &EventId,
    kind: NotificationType,
    ring: &[OwnedUserId],
    intent: Option<CallIntent>,
) -> Option<ruma::serde::Raw<ruma::events::AnyMessageLikeEventContent>> {
    let content = notification_content(membership_event_id, kind, ring, intent);
    ruma::serde::Raw::new(&AnnouncementOut {
        content,
        text: [TextOut {
            body: ANNOUNCEMENT_FALLBACK_TEXT,
        }],
    })
    .ok()
    .map(ruma::serde::Raw::cast_unchecked)
}

#[derive(serde::Serialize)]
struct TextOut {
    body: &'static str,
}

#[derive(serde::Serialize)]
struct AnnouncementOut {
    #[serde(flatten)]
    content: RtcNotificationEventContent,
    #[serde(rename = "m.text")]
    text: [TextOut; 1],
}

/// A decline event stamped with the empty `m.mentions` message events carry.
#[derive(serde::Serialize)]
pub struct DeclineOut {
    #[serde(flatten)]
    pub content: ruma::events::rtc::decline::RtcDeclineEventContent,
    #[serde(rename = "m.mentions")]
    pub mentions: serde_json::Map<String, serde_json::Value>,
}

#[must_use]
pub fn is_call_event_type<T>(raw: &ruma::serde::Raw<T>) -> bool {
    matches!(
        raw.get_field::<String>("type").ok().flatten().as_deref(),
        Some("m.rtc.invite" | NOTIFICATION_EVENT_TYPE | "m.rtc.decline" | DECLINE_EVENT_TYPE)
    )
}

#[must_use]
pub fn is_call_membership_event_type<T>(raw: &ruma::serde::Raw<T>) -> bool {
    raw.get_field::<String>("type")
        .ok()
        .flatten()
        .is_some_and(|event_type| {
            event_type == "org.matrix.msc3401.call.member"
                || event_type == super::membership::MEMBER_EVENT_TYPE
        })
}

/// # Errors
///
/// When the event is not a call notification of someone else, or cannot be fetched.
pub async fn make_decline_event(
    room: &matrix_sdk::Room,
    event_id: &EventId,
) -> Result<ruma::events::rtc::decline::RtcDeclineEventContent, matrix_sdk::room::calls::CallError>
{
    use matrix_sdk::room::calls::CallError;
    use matrix_sdk::ruma::events::rtc::decline::RtcDeclineEventContent;
    use matrix_sdk::ruma::events::{AnySyncMessageLikeEvent, SyncMessageLikeEvent};

    match room.make_decline_call_event(event_id).await {
        Ok(content) => Ok(content),
        Err(error @ CallError::Deserialize(_)) => {
            let target = room
                .load_or_fetch_event(event_id, None)
                .await
                .map_err(|error| CallError::Fetch(Box::new(error)))?;
            let content = target.raw().get_field::<serde_json::Value>("content")?;
            if content
                .as_ref()
                .is_none_or(|content| content.get("lifetime").is_some())
            {
                return Err(error);
            }
            let Some(AnySyncMessageLikeEvent::RtcNotification(SyncMessageLikeEvent::Original(
                notification,
            ))) = parse(target.raw().json().get())
            else {
                return Err(error);
            };
            if notification.content.notification_type != NotificationType::Notification
                || notification.event_id != event_id
            {
                return Err(error);
            }
            if notification.sender == room.own_user_id() {
                return Err(CallError::DeclineOwnCall);
            }
            Ok(RtcDeclineEventContent::new(event_id))
        }
        Err(error) => Err(error),
    }
}

pub fn parse(raw: &str) -> Option<ruma::events::AnySyncMessageLikeEvent> {
    let mut event: serde_json::Value = serde_json::from_str(raw).ok()?;
    match event.get("type")?.as_str()? {
        NOTIFICATION_EVENT_TYPE => {
            let content = event.get_mut("content")?.as_object_mut()?;
            if content
                .get("notification_type")
                .and_then(serde_json::Value::as_str)
                == Some("notification")
            {
                content
                    .entry("lifetime")
                    .or_insert(DEFAULT_LIFETIME_MS.into());
            }
        }
        "m.rtc.decline" | DECLINE_EVENT_TYPE => {}
        _ => return None,
    }
    serde_json::from_value(event).ok()
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::{event_id, user_id};
    use serde_json::json;

    #[test]
    fn legacy_announcements_keep_the_deployed_wire_format() {
        let raw = super::announcement(
            event_id!("$membership"),
            super::NotificationType::Ring,
            &[user_id!("@bob:example.org").to_owned()],
            Some(crate::CallIntent::Audio),
        )
        .unwrap();
        let content: serde_json::Value = raw.deserialize_as_unchecked().unwrap();
        assert_eq!(content["notification_type"], "ring");
        assert_eq!(content["m.call.intent"], "audio");
        assert_eq!(content["lifetime"], 90_000);
        assert_eq!(
            content["m.mentions"]["user_ids"],
            json!(["@bob:example.org"])
        );
        assert_eq!(content["m.relates_to"]["event_id"], "$membership");
        assert_eq!(content["m.text"], json!([{"body":"Call started"}]));
    }

    #[test]
    fn a_system_call_has_one_uuid_per_account_room_and_event() {
        assert_eq!(
            super::system_call_uuid("@alice:example.org", "!room:example.org", "$e"),
            "27BFD2FA-EC63-8E67-B6DF-39890CFDF152"
        );
        assert_ne!(
            super::system_call_uuid("@bob:example.org", "!room:example.org", "$e"),
            super::system_call_uuid("@alice:example.org", "!room:example.org", "$e")
        );
    }

    #[test]
    fn legacy_visual_notifications_can_omit_lifetime() {
        let event = json!({
            "type": super::NOTIFICATION_EVENT_TYPE, "event_id":"$legacy",
            "sender":"@bob:example.org", "origin_server_ts":1000,
            "content":{"notification_type":"notification", "sender_ts":1000,
                "m.mentions":{"room":true}}
        });
        assert!(super::parse(&event.to_string()).is_some());
    }
}
