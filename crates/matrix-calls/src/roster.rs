//! Who is in a room's call, from both kinds of membership.

use matrix_sdk::Room;
use matrix_sdk::ruma::OwnedUserId;
use matrix_sdk::ruma::events::room::member::MembershipState;

use crate::membership::{self, CallMember};
use crate::room_slot::{look_up_slot, may_be_encrypted};
use crate::slot::{LEGACY_SLOT_ID, SLOT_ID};
use crate::sticky;

#[derive(Default, PartialEq, Eq)]
pub struct VoiceRoomRoster {
    pub participants: Vec<OwnedUserId>,
    pub screen_sharers: Vec<OwnedUserId>,
}

#[must_use]
pub fn affects_voice_roster(update: &matrix_sdk_base::sticky::StickyEventsUpdate) -> bool {
    update
        .added
        .iter()
        .chain(&update.updated)
        .map(|event| &event.key)
        .chain(update.removed.iter().map(|removal| &removal.key))
        .any(|key| key.event_type.to_string() == membership::MEMBER_EVENT_TYPE)
}

pub(crate) async fn sticky_room_members(room: &Room) -> Vec<CallMember> {
    let events = sticky::live_events(room);
    if events.is_empty() {
        return Vec::new();
    }
    let now = crate::now_ms();
    let encrypted = may_be_encrypted(room).await;
    let mut sticky = membership::StickyMemberships::default();
    for event in events {
        event.apply(&mut sticky, encrypted, now);
    }
    let mut sticky_members = sticky.members(now);
    for slot in [SLOT_ID, LEGACY_SLOT_ID] {
        if sticky_members.iter().any(|member| member.slot == slot)
            && look_up_slot(room, encrypted, slot).await.closed()
        {
            sticky_members.retain(|member| member.slot != slot);
        }
    }
    let mut verified_sticky = Vec::new();
    for member in sticky_members {
        if room
            .get_member_no_sync(&member.user_id)
            .await
            .ok()
            .flatten()
            .is_none_or(|user| user.membership() != &MembershipState::Join)
        {
            continue;
        }
        verified_sticky.push(member);
    }
    verified_sticky
}

pub async fn voice_room_roster(room: &Room) -> VoiceRoomRoster {
    let mut members = membership::active_members(room).await;
    let verified_sticky = sticky_room_members(room).await;
    members.retain(|member| {
        !verified_sticky
            .iter()
            .any(|sticky| sticky.device_id.is_none() && sticky.user_id == member.user_id)
    });
    merge_sticky(&mut members, verified_sticky);
    members.sort_by(|a, b| (a.joined_ts, &a.identity).cmp(&(b.joined_ts, &b.identity)));
    let mut sdk_only = room.active_room_call_participants();
    let mut roster = VoiceRoomRoster::default();
    for member in members {
        if member.screen_sharing && !roster.screen_sharers.contains(&member.user_id) {
            roster.screen_sharers.push(member.user_id.clone());
        }
        // Keep SDK memberships with unsupported foci, without listing devices that
        // also published a sticky membership twice.
        if let Some(index) = sdk_only.iter().position(|id| *id == member.user_id)
            && member
                .device_id
                .as_deref()
                .is_none_or(|device| room.is_device_in_active_room_call(&member.user_id, device))
        {
            sdk_only.remove(index);
        }
        roster.participants.push(member.user_id);
    }
    roster.participants.extend(sdk_only);
    roster
}

pub(crate) fn merge_sticky(members: &mut Vec<CallMember>, sticky: Vec<CallMember>) {
    members.retain(|member| {
        !sticky
            .iter()
            .any(|new| new.user_id == member.user_id && new.device_id == member.device_id)
    });
    members.extend(sticky);
}

#[cfg(test)]
mod tests {
    use fake_server::{get_match, raw};

    use super::*;

    #[tokio::test]
    async fn a_sticky_member_without_an_open_slot_is_not_on_the_roster() {
        use matrix_sdk::ruma::{events::AnySyncStateEvent, serde::Raw};
        use matrix_sdk_test::JoinedRoomBuilder;
        use serde_json::json;

        let server = matrix_sdk::test_utils::mocks::MatrixMockServer::new().await;
        server.mock_room_state_encryption().plain().mount().await;
        get_match(&server, r"/rooms/.*/state/.*rtc\.slot/")
            .refuse(404, "M_NOT_FOUND")
            .await;
        let client = server.client_builder().build().await;
        let room_id = matrix_sdk::ruma::room_id!("!voice:example.org");
        let joined = json!({
            "type": "m.room.member", "state_key": "@other:example.org", "sender": "@other:example.org",
            "event_id": "$join", "origin_server_ts": 1, "content": {"membership": "join"},
        });
        let room = server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id).add_state_event(
                    Raw::new(&joined)
                        .unwrap()
                        .cast_unchecked::<AnySyncStateEvent>(),
                ),
            )
            .await;
        let now = crate::now_ms();
        let mut response =
            ruma::api::client::sync::sync_events::msc4186::Response::new("1".to_owned());
        let mut sticky_room =
            ruma::api::client::sync::sync_events::msc4186::response::StickyEventsRoom::default();
        sticky_room.events.push(raw(&json!({
            "type": membership::MEMBER_EVENT_TYPE, "sender": "@other:example.org",
            "event_id": "$member", "origin_server_ts": now,
            "msc4354_sticky": {"duration_ms": 900_000},
            "content": {
                "msc4354_sticky_key": "member", "slot_id": SLOT_ID,
                "application": {"type": "m.call"},
                "member": {"id": "member", "membership": "join"},
                "transports": {"published": [{"type": "m.livekit", "url": "wss://sfu.example"}]}
            }
        })));
        response
            .extensions
            .sticky_events
            .rooms
            .insert(room.room_id().to_owned(), sticky_room);
        client
            .process_sliding_sync_test_helper(
                &response,
                &matrix_sdk_base::RequestedRequiredStates::default(),
            )
            .await
            .unwrap();

        assert_eq!(sticky_room_members(&room).await, Vec::<CallMember>::new());
    }
}
