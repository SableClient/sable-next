use serde_json::Value;

pub const SLOT_ID: &str = "m.call#room";
pub const SLOT_TYPE: &str = "m.rtc.slot";
pub const LEGACY_SLOT_ID: &str = "m.call#ROOM";
pub const LEGACY_SLOT_TYPE: &str = "org.matrix.msc4143.rtc.slot";
pub const SLOT_TYPES: [&str; 2] = [SLOT_TYPE, LEGACY_SLOT_TYPE];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotState {
    Open,
    Closed,
    UnknownEncryption,
}

#[must_use]
pub fn slot_types(slot_id: &str) -> &'static [&'static str] {
    if slot_id == LEGACY_SLOT_ID {
        &SLOT_TYPES
    } else {
        &[SLOT_TYPE]
    }
}

#[must_use]
#[expect(
    clippy::indexing_slicing,
    reason = "serde_json::Value indexing returns Null for missing fields"
)]
pub fn slot_state(slot_id: &str, content: &Value, encrypted: bool) -> SlotState {
    if content["status"] != "open" || content["application"]["type"] != "m.call" {
        return SlotState::Closed;
    }
    let encryption = content.get("encryption");
    if slot_id == LEGACY_SLOT_ID {
        return match encryption.and_then(|encryption| encryption["type"].as_str()) {
            Some("m.per_member" | "org.matrix.msc4143.per_member") | None => SlotState::Open,
            Some(_) if encrypted => SlotState::UnknownEncryption,
            Some(_) => SlotState::Open,
        };
    }
    if !encrypted {
        return if encryption.is_none() {
            SlotState::Open
        } else {
            SlotState::Closed
        };
    }
    match encryption.and_then(|encryption| encryption["type"].as_str()) {
        Some("m.per_member") => SlotState::Open,
        Some(_) => SlotState::UnknownEncryption,
        None => SlotState::Closed,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{LEGACY_SLOT_ID, SLOT_ID, SlotState, slot_state};

    #[test]
    fn a_slot_must_match_the_encryption_of_its_room() {
        let open = |encryption: Option<serde_json::Value>| {
            let mut slot = json!({"status": "open", "application": {"type": "m.call"}});
            if let Some(encryption) = encryption {
                slot["encryption"] = encryption;
            }
            slot
        };
        for (slot, encrypted, expected) in [
            (open(None), false, SlotState::Open),
            (open(None), true, SlotState::Closed),
            (
                open(Some(json!({"type": "m.per_member"}))),
                true,
                SlotState::Open,
            ),
            (
                open(Some(json!({"type": "m.per_member"}))),
                false,
                SlotState::Closed,
            ),
            (open(Some(json!({}))), true, SlotState::Closed),
            (
                open(Some(json!({"type": "example.other"}))),
                true,
                SlotState::UnknownEncryption,
            ),
        ] {
            assert_eq!(slot_state(SLOT_ID, &slot, encrypted), expected, "{slot}");
        }
    }

    #[test]
    fn only_an_open_call_slot_is_open() {
        for slot in [
            json!({}),
            json!({"status": "closed", "application": {"type": "m.call"}}),
            json!({"status": "open"}),
            json!({"status": "open", "application": {"type": "m.other"}}),
            json!({"status": 1, "application": "m.call"}),
        ] {
            assert_eq!(
                slot_state(SLOT_ID, &slot, false),
                SlotState::Closed,
                "{slot}"
            );
        }
    }

    #[test]
    fn a_legacy_slot_does_not_have_to_name_its_encryption() {
        let slot = json!({"status": "open", "application": {"type": "m.call"}});
        assert_eq!(slot_state(LEGACY_SLOT_ID, &slot, true), SlotState::Open);
    }

    #[test]
    fn a_legacy_slot_with_an_unknown_encryption_is_not_joined() {
        for (kind, expected) in [
            ("m.per_member", SlotState::Open),
            ("org.matrix.msc4143.per_member", SlotState::Open),
            ("example.other", SlotState::UnknownEncryption),
        ] {
            let slot = json!({
                "status": "open", "application": {"type": "m.call"}, "encryption": {"type": kind}
            });
            assert_eq!(slot_state(LEGACY_SLOT_ID, &slot, true), expected, "{kind}");
        }
    }
}
