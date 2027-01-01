//! The slot event that opens a room for calls.

use matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState;
use matrix_sdk::ruma::api::client::state::get_state_event_for_key;
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::{EncryptionState, HttpError, Room};
use serde::Serialize;
use serde_json::Value;

use crate::slot::{LEGACY_SLOT_ID, LEGACY_SLOT_TYPE, SLOT_TYPE, SlotState, slot_state, slot_types};

pub(crate) fn slot_type(slot: &str) -> &'static str {
    if slot == LEGACY_SLOT_ID {
        LEGACY_SLOT_TYPE
    } else {
        SLOT_TYPE
    }
}

pub(crate) async fn stored_slot(room: &Room, event_type: &str, slot_id: &str) -> Option<Value> {
    let raw = room
        .get_state_event(event_type.into(), slot_id)
        .await
        .ok()
        .flatten()?;
    let content = match raw {
        RawAnySyncOrStrippedState::Sync(event) => event.get_field("content"),
        RawAnySyncOrStrippedState::Stripped(event) => event.get_field("content"),
    };
    content.ok().flatten()
}

pub(crate) async fn fetched_slot(
    room: &Room,
    event_type: &str,
    slot_id: &str,
) -> Result<Option<Value>, HttpError> {
    let response = match room
        .client()
        .send(get_state_event_for_key::v3::Request::new(
            room.room_id().to_owned(),
            event_type.into(),
            slot_id.to_owned(),
        ))
        .await
    {
        Ok(response) => response,
        Err(error) if error.client_api_error_kind() == Some(&ErrorKind::NotFound) => {
            return Ok(None);
        }
        Err(error) => return Err(error),
    };
    let value = serde_json::from_str::<Value>(response.event_or_content.get()).ok();
    Ok(value.map(|value| value.get("content").cloned().unwrap_or(value)))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum SlotLookup {
    Open,
    Closed,
    Missing,
    Unsupported,
    Unknown,
}

impl SlotLookup {
    pub(crate) const fn closed(self) -> bool {
        matches!(self, Self::Closed | Self::Unsupported)
    }
}

pub(crate) async fn look_up_slot(room: &Room, encrypted: bool, slot_id: &str) -> SlotLookup {
    let mut lookup = if slot_id == LEGACY_SLOT_ID {
        SlotLookup::Missing
    } else {
        SlotLookup::Closed
    };
    let mut unknown = false;
    for event_type in slot_types(slot_id) {
        let content = match stored_slot(room, event_type, slot_id).await {
            Some(content) => Some(content),
            None => fetched_slot(room, event_type, slot_id)
                .await
                .unwrap_or_else(|_| {
                    unknown = true;
                    None
                }),
        };
        let Some(content) = content else {
            continue;
        };
        match slot_state(slot_id, &content, encrypted) {
            SlotState::Open => return SlotLookup::Open,
            SlotState::UnknownEncryption => lookup = SlotLookup::Unsupported,
            SlotState::Closed if lookup == SlotLookup::Missing => lookup = SlotLookup::Closed,
            SlotState::Closed => {}
        }
    }
    if unknown { SlotLookup::Unknown } else { lookup }
}

#[derive(Serialize)]
pub(crate) enum SlotStatus {
    #[serde(rename = "open")]
    Open,
}

#[derive(Serialize)]
#[serde(tag = "type")]
pub(crate) enum SlotApplication {
    #[serde(rename = "m.call")]
    Call,
}

#[derive(Serialize)]
#[serde(tag = "type")]
pub(crate) enum SlotEncryption {
    #[serde(rename = "m.per_member")]
    PerMember,
}

#[derive(Serialize)]
pub struct OpenSlot {
    status: SlotStatus,
    application: SlotApplication,
    #[serde(skip_serializing_if = "Option::is_none")]
    encryption: Option<SlotEncryption>,
}

impl OpenSlot {
    #[must_use]
    pub const fn new(encrypted: bool) -> Self {
        Self {
            status: SlotStatus::Open,
            application: SlotApplication::Call,
            encryption: if encrypted {
                Some(SlotEncryption::PerMember)
            } else {
                None
            },
        }
    }
}

#[derive(Debug)]
pub enum SlotBlocked {
    Unsupported,
    Unknown,
    NotAllowed,
    Missing,
    Send(matrix_sdk::Error),
}

pub(crate) async fn may_open_slot(room: &Room, slot: &str) -> bool {
    room.power_levels_or_default()
        .await
        .user_can_send_state(room.own_user_id(), slot_type(slot).into())
}

pub(crate) async fn ensure_open_slot(
    room: &Room,
    encrypted: bool,
    slot: &str,
) -> Result<(), SlotBlocked> {
    let lookup = look_up_slot(room, encrypted, slot).await;
    match lookup {
        SlotLookup::Open => return Ok(()),
        SlotLookup::Unsupported => return Err(SlotBlocked::Unsupported),
        SlotLookup::Unknown => return Err(SlotBlocked::Unknown),
        SlotLookup::Closed | SlotLookup::Missing => {}
    }
    if !may_open_slot(room, slot).await {
        return Err(if lookup == SlotLookup::Missing {
            SlotBlocked::Missing
        } else {
            SlotBlocked::NotAllowed
        });
    }
    let Ok(raw) = Raw::new(&OpenSlot::new(encrypted)) else {
        return Err(SlotBlocked::Unsupported);
    };
    room.send_state_event_raw(slot_type(slot), slot, raw.cast_unchecked())
        .await
        .map(|_| ())
        .map_err(SlotBlocked::Send)
}

/// `None` when that is not known.
pub(crate) async fn is_encrypted(room: &Room) -> Option<bool> {
    let state = room
        .latest_encryption_state()
        .await
        .inspect_err(|error| {
            tracing::warn!(room_id = %room.room_id(), "could not read the encryption state: {error}");
        })
        .ok()?;
    match state {
        EncryptionState::Encrypted => Some(true),
        EncryptionState::NotEncrypted => Some(false),
        EncryptionState::Unknown => None,
    }
}

pub(crate) async fn may_be_encrypted(room: &Room) -> bool {
    is_encrypted(room).await.unwrap_or(true)
}

#[cfg(test)]
mod tests {
    use fake_server::get_match;

    use super::*;
    use crate::slot::SLOT_ID;

    async fn slot_room(
        status: u16,
        body: Value,
    ) -> (matrix_sdk::test_utils::mocks::MatrixMockServer, Room) {
        let server = matrix_sdk::test_utils::mocks::MatrixMockServer::new().await;
        get_match(&server, r"/rooms/.*/state/.*rtc\.slot/")
            .with(wiremock::ResponseTemplate::new(status).set_body_json(body))
            .await;
        let client = server.client_builder().build().await;
        let room = server
            .sync_joined_room(&client, matrix_sdk::ruma::room_id!("!call:example.org"))
            .await;
        (server, room)
    }

    #[tokio::test]
    async fn only_the_specified_slot_is_closed_without_a_slot_event() {
        let (_server, room) = slot_room(
            404,
            serde_json::json!({"errcode": "M_NOT_FOUND", "error": "Event not found."}),
        )
        .await;

        assert!(look_up_slot(&room, false, SLOT_ID).await.closed());
        assert!(!look_up_slot(&room, false, LEGACY_SLOT_ID).await.closed());
    }

    #[tokio::test]
    async fn a_slot_that_could_not_be_fetched_is_not_closed() {
        let (_server, room) = slot_room(
            500,
            serde_json::json!({"errcode": "M_UNKNOWN", "error": "Internal error"}),
        )
        .await;

        for slot in [SLOT_ID, LEGACY_SLOT_ID] {
            assert!(!look_up_slot(&room, false, slot).await.closed());
        }
    }

    #[test]
    fn test_open_slot_serializes_with_optional_encryption() {
        let slot = |encrypted: bool| serde_json::to_value(OpenSlot::new(encrypted)).unwrap();
        assert_eq!(
            slot(false),
            serde_json::json!({"status": "open", "application": {"type": "m.call"}})
        );
        assert_eq!(
            slot(true),
            serde_json::json!({
                "status": "open",
                "application": {"type": "m.call"},
                "encryption": {"type": "m.per_member"},
            })
        );
    }
}
