#![expect(
    clippy::indexing_slicing,
    reason = "serde_json::Value indexing returns Null for missing fields"
)]

use std::time::Duration;

use matrix_sdk::Room;
use matrix_sdk::room::calls::CallError;
use matrix_sdk::ruma::room::RoomType;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{EventId, UserId};
use serde_json::Value;

use crate::membership::{self, CallMember};
use crate::slot::{LEGACY_SLOT_ID, SLOT_ID};
use crate::{CallIntent, incoming, invite_content, notify, room_slot, sticky};

pub(crate) async fn announce(
    room: &Room,
    membership_event_id: &EventId,
    own: &CallMember,
    intent: Option<CallIntent>,
) {
    if room.room_type() == Some(RoomType::Call) {
        return;
    }
    let direct = room.is_direct().await.unwrap_or(false);
    let mut users: Vec<String> = room
        .joined_user_ids()
        .await
        .unwrap_or_default()
        .into_iter()
        .filter(|user| user != room.own_user_id())
        .map(|user| user.to_string())
        .collect();
    users.sort();
    users.dedup();
    if direct && users.is_empty() {
        return;
    }
    let power_levels = room.power_levels_or_default().await;
    if !direct && !power_levels.user_can_trigger_room_notification(room.own_user_id()) {
        tracing::warn!("call invitation not sent: no permission to notify the room");
        return;
    }
    let slot = own.slot;
    let supported = room
        .client()
        .supports_sticky_events()
        .await
        .unwrap_or(false);
    if supported
        && room_slot::ensure_open_slot(room, room_slot::may_be_encrypted(room).await, slot)
            .await
            .inspect_err(|blocked| {
                if let room_slot::SlotBlocked::Send(error) = blocked {
                    tracing::warn!(?error, "could not open the call slot");
                }
            })
            .is_ok()
    {
        let content =
            invite_content::content(slot, direct, &users, membership_event_id.as_str(), intent);
        let mut current = invite_content::Invitations::default();
        current.slots.insert(slot.to_owned(), true);
        for event in incoming::cached_state(room, "org.matrix.msc3401.call.member").await {
            current.apply(&event, crate::now_ms(), false);
        }
        for event in sticky::live_events(room) {
            let event = event.into_value();
            let allowed = event["sender"]
                .as_str()
                .and_then(|user| UserId::parse(user).ok())
                .is_some_and(|sender| power_levels.user_can_trigger_room_notification(&sender));
            current.apply(&event, crate::now_ms(), allowed);
        }
        if current.duplicate(&content, &users, crate::now_ms()) {
            return;
        }
        if let Err(error) = room
            .send_raw(notify::NOTIFICATION_EVENT_TYPE, content)
            .with_sticky_duration(Duration::from_millis(invite_content::STICKY_MS))
            .await
        {
            tracing::warn!(?error, "could not invite the room to the call");
        }
    } else if slot == SLOT_ID {
        tracing::warn!("call invitation not sent: no open call slot or sticky event support");
    } else {
        let kind = if direct {
            notify::NotificationType::Ring
        } else {
            notify::NotificationType::Notification
        };
        let targets: Vec<_> = if direct {
            users
                .iter()
                .filter_map(|user| UserId::parse(user).ok())
                .collect()
        } else {
            Vec::new()
        };
        if let Some(raw) = notify::announcement(membership_event_id, kind, &targets, intent)
            && let Err(error) = room.send_raw(notify::NOTIFICATION_EVENT_TYPE, raw).await
        {
            tracing::warn!(?error, "could not announce the legacy call");
        }
    }
}

pub(crate) async fn withdraw(room: &Room, own: &CallMember, slot_closed: bool) {
    if !room
        .client()
        .supports_sticky_events()
        .await
        .unwrap_or(false)
    {
        return;
    }
    let others = own.slot == LEGACY_SLOT_ID
        && membership::active_members(room)
            .await
            .into_iter()
            .any(|member| !member.is_own(&own.user_id, own.own_device_id()))
        || sticky::live_events(room).into_iter().any(|event| {
            membership::sticky_member(event.value()).is_some_and(|member| {
                member.slot == own.slot
                    && (member.user_id != own.user_id
                        || Some(&member.member_id) != own.member_id.as_ref())
            })
        });
    if others && !slot_closed {
        return;
    }
    let Some(duration) = sticky::live_events(room)
        .into_iter()
        .map(sticky::Event::into_value)
        .filter(|event| {
            event["sender"].as_str() == Some(own.user_id.as_str())
                && event["content"]["slot_id"] == own.slot
                && matches!(
                    event["type"].as_str(),
                    Some("m.rtc.invite" | notify::NOTIFICATION_EVENT_TYPE)
                )
        })
        .map(|event| invite_content::sticky_duration(&event))
        .max()
    else {
        return;
    };
    if let Err(error) = room
        .send_raw(
            notify::NOTIFICATION_EVENT_TYPE,
            invite_content::withdrawal(own.slot),
        )
        .with_sticky_duration(duration)
        .await
    {
        tracing::warn!(?error, "could not withdraw the call invitation");
    }
}

#[derive(Debug, thiserror::Error)]
pub enum DeclineError {
    #[error("could not read the invitation")]
    Unreadable,
    #[error("the invitation is not active")]
    NotActive,
    #[error(transparent)]
    Invalid(#[from] CallError),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Sdk(#[from] matrix_sdk::Error),
}

/// Tells the room that the user won't join the call of this invitation.
///
/// # Errors
///
/// When the invitation cannot be read or is over, or the answer cannot be sent.
pub async fn decline(room: &Room, invite_id: &EventId) -> Result<(), DeclineError> {
    let cached = sticky::live_events(room)
        .into_iter()
        .map(sticky::Event::into_value)
        .find(|value| value["event_id"].as_str() == Some(invite_id.as_str()));
    let value = if let Some(value) = cached {
        value
    } else {
        let event = room.load_or_fetch_event(invite_id, None).await?;
        serde_json::from_str::<Value>(event.raw().json().get())?
    };
    let value = incoming::invite_event(room, &value)
        .await
        .ok_or(DeclineError::Unreadable)?;
    if (value["content"].get("slot_id").is_some() || value["type"] == "m.rtc.invite")
        && invite_content::Invite::parse(&value, crate::now_ms()).is_none_or(|invite| invite.modern)
    {
        let (invite, _) = incoming::active_invite(room, &value)
            .await
            .ok_or(DeclineError::NotActive)?;
        let content = serde_json::json!({
            "m.relates_to": {"rel_type": "m.reference", "event_id": invite_id},
            "m.mentions": {},
            "msc4354_sticky_key": invite.id,
            "sticky_key": invite.id,
        });
        room.send_raw(notify::DECLINE_EVENT_TYPE, content)
            .with_sticky_duration(invite_content::sticky_duration(&value))
            .await?;
    } else {
        let content = Raw::new(&notify::DeclineOut {
            content: notify::make_decline_event(room, invite_id).await?,
            mentions: serde_json::Map::new(),
        })?
        .cast_unchecked();
        room.send_raw(notify::DECLINE_EVENT_TYPE, content).await?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "announce_tests.rs"]
mod tests;
