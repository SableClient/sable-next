use matrix_sdk::Client;
use matrix_sdk::ruma::api::client::state::get_state_event_for_key;
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::events::TimelineEventType;
use matrix_sdk::ruma::events::room::member::MembershipState;
use matrix_sdk::ruma::events::{AnySyncStateEvent, AnySyncTimelineEvent};
use matrix_sdk::ruma::push::{Action, Ruleset};
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{EventId, MilliSecondsSinceUnixEpoch, OwnedUserId, RoomId, UserId};
use matrix_sdk_ui::notification_client::{
    NotificationClient, NotificationEvent, NotificationItem, NotificationProcessSetup,
    NotificationStatus, RawNotificationEvent,
};
use sable_model::text::visible_name;

use crate::nicknames::Nicknames;
use crate::preview;
use crate::protocol::{NotificationView, PushEventView, PushFetchView};

pub async fn fetch_push_event(
    client: &Client,
    sync_service: std::sync::Arc<matrix_sdk_ui::sync_service::SyncService>,
    room_id: &RoomId,
    event_id: &EventId,
) -> PushFetchView {
    let setup = NotificationProcessSetup::SingleProcess { sync_service };
    fetch_push_event_with(client, setup, room_id, event_id, &|_| {}).await
}

pub(super) async fn fetch_push_event_with(
    client: &Client,
    setup: NotificationProcessSetup,
    room_id: &RoomId,
    event_id: &EventId,
    mark: &(dyn Fn(&'static str) + Sync),
) -> PushFetchView {
    mark("fetch_client");
    let Ok(notifications) = NotificationClient::new(client.clone(), setup).await else {
        return PushFetchView::Unavailable;
    };
    mark("fetch_context");
    match related_notification(&notifications, client, room_id, event_id).await {
        Ok(NotificationStatus::Event(item))
            if item
                .actions
                .as_deref()
                .is_some_and(|actions| !notifies(actions)) =>
        {
            PushFetchView::Discard
        }
        Ok(NotificationStatus::Event(item))
            if item.actions.is_none()
                && item.is_room_encrypted == Some(true)
                && every_encrypted_event_pushed(client).await =>
        {
            PushFetchView::Discard
        }
        Ok(NotificationStatus::Event(item)) => {
            let raw = match &item.raw_event {
                RawNotificationEvent::Timeline(raw) => raw.json().get(),
                RawNotificationEvent::Invite(raw) => raw.json().get(),
            };
            if matches!(item.raw_event, RawNotificationEvent::Timeline(_))
                && serde_json::from_str::<AnySyncTimelineEvent>(raw)
                    .is_ok_and(|event| !is_alertable_kind(&event))
            {
                return PushFetchView::Discard;
            }
            let normalized = if let Ok(mut raw) = serde_json::from_str::<serde_json::Value>(raw)
                && is_rtc_invite(&raw)
            {
                let Some(room) = client.get_room(room_id) else {
                    return PushFetchView::Discard;
                };
                if !prepare_invite(&room, &mut raw).await {
                    return PushFetchView::Discard;
                }
                raw.get_mut("content").map(serde_json::Value::take)
            } else {
                None
            };
            let Some(mut event) = push_event_view(*item) else {
                return PushFetchView::Unavailable;
            };
            if let Some(content) = normalized {
                event.content = content;
            }
            if let Some(room) = client.get_room(room_id) {
                let is_direct = room.is_direct().await.unwrap_or(false);
                apply_direct_name(&room, &mut event.room_name, is_direct).await;
            }
            if event.sender_display_name.is_none() {
                mark("fetch_sender");
                event.sender_display_name = Some(sender_name(client, room_id, &event.sender).await);
            }
            PushFetchView::Event {
                event: Box::new(event),
            }
        }
        Ok(NotificationStatus::EventFilteredOut | NotificationStatus::EventRedacted) => {
            PushFetchView::Discard
        }
        Ok(NotificationStatus::EventNotFound) | Err(_) => PushFetchView::Unavailable,
    }
}

pub(super) async fn related_notification(
    notifications: &NotificationClient,
    client: &Client,
    room_id: &RoomId,
    event_id: &EventId,
) -> Result<NotificationStatus, matrix_sdk_ui::notification_client::Error> {
    let mut status = match client.get_room(room_id) {
        // The SDK's sliding sync fetch also downloads all of the account's data, which a
        // notification process may not have the memory for.
        Some(room) if room.state() == matrix_sdk::RoomState::Joined => {
            notifications
                .get_notification_with_context(room_id, event_id)
                .await
        }
        _ => notifications.get_notification(room_id, event_id).await,
    };
    if let Ok(NotificationStatus::Event(item)) = &status
        && client.is_user_ignored(item.event.sender()).await
    {
        status = Ok(NotificationStatus::EventFilteredOut);
    }
    if let Ok(NotificationStatus::Event(item)) = &mut status
        && let (Some(actions), RawNotificationEvent::Timeline(raw), Some(room)) = (
            item.actions.take(),
            &item.raw_event,
            client.get_room(room_id),
        )
    {
        item.actions = Some(crate::push_rules::related_actions(&room, raw, actions).await);
    }
    status
}

async fn sender_name(client: &Client, room_id: &RoomId, sender: &str) -> String {
    let request = get_state_event_for_key::v3::Request::new(
        room_id.to_owned(),
        StateEventType::RoomMember,
        sender.to_owned(),
    );
    let fetched = client.send(request).await.ok().and_then(|response| {
        serde_json::from_str::<serde_json::Value>(response.event_or_content.get()).ok()
    });
    fetched
        .as_ref()
        .map(|value| value.get("content").unwrap_or(value))
        .and_then(|content| content.get("displayname")?.as_str())
        .map(str::trim)
        .and_then(visible_name)
        .unwrap_or(sender)
        .to_owned()
}

fn push_event_view(item: NotificationItem) -> Option<PushEventView> {
    let raw = match &item.raw_event {
        RawNotificationEvent::Timeline(raw) => raw.json().get(),
        RawNotificationEvent::Invite(raw) => raw.json().get(),
    };
    let mut event: serde_json::Value = serde_json::from_str(raw).ok()?;
    let mention = item.has_mention == Some(true);
    let noisy = item.is_noisy == Some(true) || mention;
    Some(PushEventView {
        event_type: event.get("type")?.as_str()?.to_owned(),
        content: event
            .get_mut("content")
            .map(serde_json::Value::take)
            .unwrap_or_default(),
        sender: item.event.sender().to_string(),
        sender_display_name: item.sender_display_name.and_then(visible_name),
        sender_avatar_url: item.sender_avatar_url,
        room_name: item.room_computed_display_name,
        room_avatar_url: item.room_avatar_url,
        encrypted: item.is_room_encrypted == Some(true),
        noisy,
        mention,
    })
}

pub use crate::push_rules::notifies;

/// A room rule notifies state changes too, which are not worth an alert or an inbox entry.
/// Tombstones stay, as the spec's `.m.rule.tombstone` highlights them, and so do member events,
/// which its `.m.rule.member_event` silences unless the user changed that rule.
pub(crate) const fn is_alertable_kind(event: &AnySyncTimelineEvent) -> bool {
    matches!(
        event,
        AnySyncTimelineEvent::MessageLike(_)
            | AnySyncTimelineEvent::State(
                AnySyncStateEvent::RoomTombstone(_) | AnySyncStateEvent::RoomMember(_)
            )
    )
}

/// A timeline only holds the user's own invite once they accepted it. A pending one syncs as
/// stripped state.
pub(crate) fn is_accepted_invite(event: &AnySyncTimelineEvent, own: &UserId) -> bool {
    matches!(
        event,
        AnySyncTimelineEvent::State(AnySyncStateEvent::RoomMember(member))
            if member.state_key() == own && *member.membership() == MembershipState::Invite
    )
}

#[must_use]
pub fn uses_direct_push_rules(rules: &Ruleset, room: &matrix_sdk::Room) -> bool {
    crate::push_rules::direct_defaults(
        rules,
        room.direct_targets_length() != 0,
        room.joined_members_count() == 2,
    )
}

pub async fn every_encrypted_event_pushed(client: &Client) -> bool {
    client
        .account()
        .push_rules()
        .await
        .is_ok_and(|rules| crate::push_rules::pushes_every_encrypted_event(&rules))
}

/// `None` when sync did not deliver enough to alert with, as for an event that is still encrypted
/// or whose sender is not known yet.
pub(crate) async fn synced_notification(
    room: &matrix_sdk::Room,
    raw: &Raw<AnySyncTimelineEvent>,
    event: &AnySyncTimelineEvent,
    actions: &[Action],
    nicknames: &Nicknames,
) -> Option<NotificationView> {
    if raw_is_encrypted(raw)
        || matches!(event, AnySyncTimelineEvent::MessageLike(event) if event.is_redacted())
        || room.client().is_user_ignored(event.sender()).await
    {
        return None;
    }
    let sender = room.get_member_no_sync(event.sender()).await.ok()??;
    let content = raw.get_field("content").ok().flatten();
    let (body, emotes) = preview::describe_authored(event, content.as_ref());
    let view = NotificationView {
        user_id: room.own_user_id().to_owned(),
        room_id: room.room_id().to_owned(),
        event_id: Some(event.event_id().to_owned()),
        room_name: room.display_name().await.ok()?.to_string(),
        room_avatar_url: room.avatar_url().map(|url| url.to_string()),
        is_direct: room.is_direct().await.ok()?,
        encrypted: room
            .latest_encryption_state()
            .await
            .is_ok_and(|state| state.is_encrypted()),
        sender: event.sender().to_owned(),
        sender_name: sender
            .display_name()
            .and_then(visible_name)
            .map(ToOwned::to_owned),
        sender_avatar_url: sender.avatar_url().map(ToString::to_string),
        body,
        emotes,
        mention: actions.iter().any(Action::is_highlight),
        noisy: Some(actions.iter().any(|action| action.sound().is_some())),
    };
    Some(personalized(room, view, content.as_ref(), nicknames).await)
}

pub(crate) async fn fetched_notification(
    notifications: &NotificationClient,
    room: &matrix_sdk::Room,
    event_id: &EventId,
    discard_undecryptable: bool,
    nicknames: &Nicknames,
) -> Option<NotificationView> {
    match notifications
        .get_notification_with_context(room.room_id(), event_id)
        .await
    {
        Ok(NotificationStatus::Event(item))
            if !(discard_undecryptable && still_encrypted(&item.event)) =>
        {
            let content = event_content(&item);
            let view = view(
                room.own_user_id().to_owned(),
                room.room_id(),
                event_id,
                *item,
                content.as_ref(),
            );
            Some(personalized(room, view, content.as_ref(), nicknames).await)
        }
        _ => None,
    }
}

async fn personalized(
    room: &matrix_sdk::Room,
    mut view: NotificationView,
    content: Option<&serde_json::Value>,
    nicknames: &Nicknames,
) -> NotificationView {
    apply_direct(room, &mut view).await;
    nicknames.apply_notification(&mut view);
    apply_per_message_profile(&mut view, content);
    view
}

fn event_content(item: &NotificationItem) -> Option<serde_json::Value> {
    match &item.raw_event {
        RawNotificationEvent::Timeline(raw) => raw.get_field("content").ok().flatten(),
        RawNotificationEvent::Invite(_) => None,
    }
}

/// A per-message profile's name and avatar win over the account's and a nickname, as in the
/// timeline. A direct chat is presented as its sender, so it takes them too.
fn apply_per_message_profile(view: &mut NotificationView, content: Option<&serde_json::Value>) {
    let Some(profile) = crate::view::per_message_profile(content) else {
        return;
    };
    if let Some(name) = profile.display_name {
        if view.is_direct {
            view.room_name.clone_from(&name);
        }
        view.sender_name = Some(name);
    }
    if let Some(avatar) = profile.avatar_url {
        view.sender_avatar_url = (!avatar.is_empty()).then_some(avatar);
        if view.is_direct {
            view.room_avatar_url.clone_from(&view.sender_avatar_url);
        }
    }
}

fn still_encrypted(event: &NotificationEvent) -> bool {
    matches!(
        event,
        NotificationEvent::Timeline(event)
            if event.event_type() == TimelineEventType::RoomEncrypted
    )
}

pub(crate) fn raw_is_encrypted(raw: &Raw<AnySyncTimelineEvent>) -> bool {
    raw.get_field::<String>("type").ok().flatten().as_deref() == Some("m.room.encrypted")
}

async fn apply_direct(room: &matrix_sdk::Room, view: &mut NotificationView) {
    let is_direct = view.is_direct;
    view.is_direct = is_direct && crate::room_view::is_one_to_one(room);
    apply_direct_name(room, &mut view.room_name, is_direct).await;
}

async fn apply_direct_name(room: &matrix_sdk::Room, name: &mut String, is_direct: bool) {
    if is_direct && let Some(peer) = direct_name(room).await {
        *name = peer;
    }
}

/// An unnamed direct chat is named after its direct target, as in the room list.
pub(super) async fn direct_name(room: &matrix_sdk::Room) -> Option<String> {
    if room.name().is_some() {
        return None;
    }
    crate::room_view::direct_peer_name(room).await
}

pub(crate) async fn invite_notification(
    room: &matrix_sdk::Room,
    actions: &[Action],
) -> Option<NotificationView> {
    let invite = room.invite_details().await.ok()?;
    Some(NotificationView {
        user_id: room.own_user_id().to_owned(),
        room_id: room.room_id().to_owned(),
        event_id: None,
        room_name: room.display_name().await.ok()?.to_string(),
        room_avatar_url: room.avatar_url().map(|url| url.to_string()),
        is_direct: room.is_direct().await.unwrap_or(false) && crate::room_view::is_one_to_one(room),
        encrypted: room.encryption_state().is_encrypted(),
        sender: invite.inviter_id,
        sender_name: invite.inviter.as_ref().and_then(|member| {
            member
                .display_name()
                .and_then(visible_name)
                .map(ToOwned::to_owned)
        }),
        sender_avatar_url: invite
            .inviter
            .as_ref()
            .and_then(|member| member.avatar_url().map(ToString::to_string)),
        body: "invited you".to_owned(),
        emotes: Vec::new(),
        mention: actions.iter().any(Action::is_highlight),
        noisy: Some(actions.iter().any(|action| action.sound().is_some())),
    })
}

const BACKFILL_GRACE_MS: u64 = 60_000;
pub const NOISY_KEY: &str = "moe.sable.noisy";

#[must_use]
pub fn is_backfill(
    now: MilliSecondsSinceUnixEpoch,
    origin_server_ts: MilliSecondsSinceUnixEpoch,
) -> bool {
    let now: u64 = now.get().into();
    let sent: u64 = origin_server_ts.get().into();
    sent < now.saturating_sub(BACKFILL_GRACE_MS)
}

pub async fn is_read(room: &matrix_sdk::Room, sent: MilliSecondsSinceUnixEpoch) -> bool {
    room.unread_notification_counts().notification_count == 0
        && crate::inbox::receipt_ts(room).await.unwrap_or(0) >= u64::from(sent.get())
}

fn view(
    user_id: OwnedUserId,
    room_id: &RoomId,
    event_id: &EventId,
    item: NotificationItem,
    content: Option<&serde_json::Value>,
) -> NotificationView {
    let (body, emotes) = match &item.event {
        NotificationEvent::Invite(_) => ("invited you".to_owned(), Vec::new()),
        NotificationEvent::Timeline(event) => preview::describe_authored(event.as_ref(), content),
    };
    NotificationView {
        user_id,
        room_id: room_id.to_owned(),
        event_id: Some(event_id.to_owned()),
        room_name: item.room_computed_display_name,
        room_avatar_url: item.room_avatar_url,
        is_direct: item.is_direct_message_room,
        encrypted: item.is_room_encrypted.unwrap_or(false),
        sender: item.event.sender().to_owned(),
        sender_name: item.sender_display_name.and_then(visible_name),
        sender_avatar_url: item.sender_avatar_url,
        body,
        emotes,
        mention: item.has_mention.unwrap_or(false),
        noisy: item.is_noisy,
    }
}

pub(super) fn is_rtc_invite(event: &serde_json::Value) -> bool {
    matches!(
        event["type"].as_str(),
        Some("m.rtc.invite" | "org.matrix.msc4075.rtc.notification")
    )
}

pub(super) async fn prepare_invite(room: &matrix_sdk::Room, event: &mut serde_json::Value) -> bool {
    let Some(invite) = crate::calls::validate_invite(room, event).await else {
        return false;
    };
    let now = crate::now_ms();
    let remaining = invite.expires_at_ms.saturating_sub(now);
    if remaining == 0 {
        return false;
    }
    // These fields describe local presentation; they are never sent back into the room.
    let content = &mut event["content"];
    content["notification_type"] = if invite.ring { "ring" } else { "notification" }.into();
    content["sender_ts"] = now.into();
    content["lifetime"] = remaining.into();
    content["m.call.intent"] = if invite.has_video { "video" } else { "audio" }.into();
    content["body"] = "Call started".into();
    true
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::{MilliSecondsSinceUnixEpoch, UInt};

    use super::is_backfill;

    fn ts(millis: u32) -> MilliSecondsSinceUnixEpoch {
        MilliSecondsSinceUnixEpoch(UInt::from(millis))
    }

    #[test]
    fn a_replayed_event_is_backfill_and_a_recent_one_is_not() {
        let now = ts(120_000);
        assert!(is_backfill(now, ts(1_000)));
        assert!(!is_backfill(now, ts(120_000)));
        assert!(!is_backfill(now, ts(200_000)));
        assert!(!is_backfill(now, ts(61_000)));
        assert!(is_backfill(now, ts(59_000)));
    }
}
