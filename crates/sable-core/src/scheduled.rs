use crate::outgoing::with_relation;
use std::collections::BTreeSet;
use std::time::Duration;

use matrix_sdk::ruma::api::client::delayed_events::update_delayed_event::UpdateAction;
use matrix_sdk::ruma::api::client::delayed_events::{
    DelayedEventData, get_all_delayed_events, get_delayed_event,
};
use matrix_sdk::ruma::api::client::discovery::get_capabilities;
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::events::room::message::{Relation, RoomMessageEventContent};
use matrix_sdk::ruma::{OwnedEventId, OwnedMxcUri, OwnedRoomId, UInt};
use mime::Mime;
use serde::Serialize;

use crate::ResultExt;
use crate::SignedIn;
use crate::delayed_events::{self, DelayedEventsSupport};
use crate::protocol::PerMessageProfileView;
use crate::protocol::{AttachmentInfoView, RpcCode, RpcError, ScheduledMessageView};
use crate::view::{SPOILER_PROPERTY, alt_annotation};
use sable_model::animation::gif_flags;

#[sable_macros::wire(params)]
pub struct CancelScheduledParams {
    pub delay_id: String,
}

#[sable_macros::wire(params)]
pub struct ScheduleAttachmentParams {
    pub room_id: OwnedRoomId,
    pub filename: String,
    pub mime: String,
    pub url: String,
    pub size: u64,
    #[serde(default)]
    pub info: Option<AttachmentInfoView>,
    #[serde(default)]
    pub spoiler: bool,
    #[serde(default)]
    pub alt: Option<String>,
    pub delay_ms: u64,
    #[serde(default)]
    pub persona: Option<PerMessageProfileView>,
    #[serde(default)]
    pub in_reply_to: Option<OwnedEventId>,
    #[serde(default)]
    pub silent_reply: bool,
    #[serde(default)]
    pub thread_root: Option<OwnedEventId>,
}

#[sable_macros::wire(params)]
pub struct SendScheduledParams {
    pub delay_id: String,
}

const SCHEDULED_IDS_KEY: &[u8] = b"sable.scheduled";

/// What this device scheduled on a server that cannot list it.
type ScheduledIds = BTreeSet<(OwnedRoomId, String)>;

#[derive(Serialize)]
struct MediaInfoOut {
    mimetype: String,
    size: u64,
    #[serde(rename = "w", skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(rename = "h", skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
    #[serde(rename = "duration", skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u32>,
    #[serde(
        rename = "xyz.amorgan.blurhash",
        skip_serializing_if = "Option::is_none"
    )]
    blurhash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    is_animated: Option<bool>,
    #[serde(flatten)]
    playback: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize)]
#[serde(tag = "msgtype")]
enum AttachmentKind {
    #[serde(rename = "m.image")]
    Image,
    #[serde(rename = "m.video")]
    Video,
    #[serde(rename = "m.audio")]
    Audio,
    #[serde(rename = "m.file")]
    File,
}

#[derive(Serialize)]
struct AttachmentOut {
    #[serde(flatten)]
    kind: AttachmentKind,
    body: String,
    url: String,
    info: MediaInfoOut,
    #[serde(flatten)]
    extra: serde_json::Map<String, serde_json::Value>,
}

fn replied_to<C>(relation: Option<&Relation<C>>) -> (Option<OwnedEventId>, Option<OwnedEventId>) {
    match relation {
        Some(Relation::Reply(reply)) => (Some(reply.in_reply_to.event_id.clone()), None),
        Some(Relation::Thread(thread)) => (
            thread
                .in_reply_to
                .as_ref()
                .filter(|_| !thread.is_falling_back)
                .map(|reply| reply.event_id.clone()),
            Some(thread.event_id.clone()),
        ),
        _ => (None, None),
    }
}

fn attachment_content(
    filename: String,
    mime: &Mime,
    url: OwnedMxcUri,
    size: u64,
    info: AttachmentInfoView,
    spoiler: bool,
    alt: Option<&str>,
) -> AttachmentOut {
    let kind = match mime.type_() {
        mime::IMAGE => AttachmentKind::Image,
        mime::VIDEO => AttachmentKind::Video,
        mime::AUDIO => AttachmentKind::Audio,
        _ => AttachmentKind::File,
    };
    let alt = alt.map(|alt| alt_annotation(url.as_str(), alt));
    AttachmentOut {
        kind,
        body: filename,
        url: url.into(),
        info: MediaInfoOut {
            mimetype: mime.essence_str().to_owned(),
            size,
            width: info.width,
            height: info.height,
            duration_ms: info.duration_ms,
            blurhash: info.blurhash,
            is_animated: info.animated.filter(|_| mime.type_() == mime::IMAGE),
            playback: if mime.type_() == mime::VIDEO && info.gif == Some(true) {
                gif_flags()
            } else {
                serde_json::Map::new()
            },
        },
        extra: spoiler
            .then(|| (SPOILER_PROPERTY.to_owned(), serde_json::Value::Bool(true)))
            .into_iter()
            .chain(alt)
            .collect(),
    }
}

impl SignedIn {
    pub(crate) async fn delayed_events_support(&self) -> Result<DelayedEventsSupport, RpcError> {
        delayed_events::support(self.client())
            .await
            .or_failed(self.core(), "delayed_events_supported")
    }

    /// MSC4140 reads a missing `m.delayed_events` capability as no support.
    pub(crate) async fn scheduling_supported(&self) -> Result<bool, RpcError> {
        if !self.delayed_events_support().await?.any() {
            return Ok(false);
        }
        let capabilities = self
            .client()
            .send(get_capabilities::v3::Request::new())
            .await
            .or_failed(self.core(), "delayed_events_capability")?;
        Ok(capabilities
            .capabilities
            .delayed_events
            .is_some_and(|limits| {
                limits.max_delay_ms != Some(Duration::ZERO)
                    && limits.max_scheduled != Some(UInt::MIN)
            }))
    }

    pub(crate) async fn schedule_message(
        &self,
        room_id: &OwnedRoomId,
        content: RoomMessageEventContent,
        delay_ms: u64,
        persona: Option<&PerMessageProfileView>,
    ) -> Result<String, RpcError> {
        let mut content =
            serde_json::to_value(content).or_failed(self.core(), "schedule_message")?;
        if let Some(profile) = &persona {
            crate::personas::stamp_profile(&mut content, profile);
        }
        self.schedule_room_message(room_id, content, delay_ms).await
    }

    async fn schedule_room_message(
        &self,
        room_id: &OwnedRoomId,
        content: serde_json::Value,
        delay_ms: u64,
    ) -> Result<String, RpcError> {
        if !self.scheduling_supported().await? {
            return Err(RpcCode::DelayedEventsUnsupported.into());
        }
        let room = self.room(room_id)?;
        if self.core().room_is_encrypted(&room).await? {
            return Err(RpcCode::EncryptedScheduleUnsupported.into());
        }

        let can_list = self.delayed_events_support().await?.can_list();
        let delay_id = room
            .send_raw("m.room.message", content)
            .into_delayed(Duration::from_millis(delay_ms))
            .await
            .or_failed(self.core(), "schedule_message")?
            .delay_id;
        if !can_list {
            // The server holds the message by now, so failing here would have it sent twice.
            let _ = self
                .edit_scheduled_ids(|ids| {
                    ids.insert((room_id.clone(), delay_id.clone()));
                })
                .await;
        }
        Ok(delay_id)
    }

    async fn scheduled_ids(&self) -> Result<ScheduledIds, RpcError> {
        let store = self.client().state_store();
        let bytes = self
            .core()
            .with_open_stores(async || store.get_custom_value(SCHEDULED_IDS_KEY).await)
            .await
            .or_failed(self.core(), "scheduled_ids")?;
        Ok(bytes
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default())
    }

    async fn edit_scheduled_ids(
        &self,
        edit: impl FnOnce(&mut ScheduledIds),
    ) -> Result<(), RpcError> {
        const LABEL: &str = "edit_scheduled_ids";
        let _guard = self.state().scheduled_writes.lock().await;
        let mut ids = self.scheduled_ids().await?;
        edit(&mut ids);
        let bytes = serde_json::to_vec(&ids).or_failed(self.core(), LABEL)?;
        let store = self.client().state_store();
        self.core()
            .with_open_stores(async || {
                store
                    .set_custom_value_no_read(SCHEDULED_IDS_KEY, bytes)
                    .await
            })
            .await
            .or_failed(self.core(), LABEL)
    }

    async fn look_up_scheduled(
        &self,
        room_id: Option<&OwnedRoomId>,
    ) -> Result<Vec<DelayedEventData>, RpcError> {
        let lookups = self
            .scheduled_ids()
            .await?
            .into_iter()
            .filter(|(room, _)| room_id.is_none_or(|wanted| room == wanted))
            .map(|id| async move {
                let request = get_delayed_event::v1::Request::new(id.1.clone());
                (id, self.client().send(request).await)
            });
        let mut events = Vec::new();
        let mut gone = ScheduledIds::new();
        for (id, response) in futures_util::future::join_all(lookups).await {
            match response {
                Ok(response) if response.delayed_event.finalized.is_none() => {
                    events.push(response.delayed_event.into());
                }
                Err(error) if error.client_api_error_kind() != Some(&ErrorKind::NotFound) => {
                    return Err(error).or_failed(self.core(), "scheduled_messages");
                }
                _ => {
                    gone.insert(id);
                }
            }
        }
        if !gone.is_empty() {
            self.edit_scheduled_ids(|ids| ids.retain(|id| !gone.contains(id)))
                .await?;
        }
        Ok(events)
    }

    pub(crate) async fn schedule_attachment(
        &self,
        ScheduleAttachmentParams {
            room_id,
            filename,
            mime,
            url,
            size,
            info,
            spoiler,
            alt,
            delay_ms,
            persona,
            in_reply_to,
            silent_reply,
            thread_root,
        }: ScheduleAttachmentParams,
    ) -> Result<String, RpcError> {
        let mime: Mime = mime.parse().map_err(|_| RpcCode::InvalidMedia)?;
        let url = OwnedMxcUri::from(url);
        if url.parts().is_err() {
            return Err(RpcCode::InvalidMedia.into());
        }

        let info = info.unwrap_or_default();
        let reply = self
            .outgoing_reply(&room_id, in_reply_to, thread_root.as_ref(), silent_reply)
            .await?;
        let mut attachment =
            attachment_content(filename, &mime, url, size, info, spoiler, alt.as_deref());
        attachment.extra =
            with_relation(Some(attachment.extra), reply.map(|reply| reply.relation()))
                .unwrap_or_default();
        let mut content =
            serde_json::to_value(attachment).or_failed(self.core(), "schedule_attachment")?;
        if let Some(profile) = &persona {
            crate::personas::stamp_profile(
                &mut content,
                &crate::personas::without_fallback(profile),
            );
        }
        self.schedule_room_message(&room_id, content, delay_ms)
            .await
    }

    pub(crate) async fn cancel_scheduled_message(
        &self,
        CancelScheduledParams { delay_id }: CancelScheduledParams,
    ) -> Result<(), RpcError> {
        self.client()
            .update_delayed_event(delay_id, UpdateAction::Cancel, None)
            .await
            .or_failed(self.core(), "cancel_scheduled_message")?;
        Ok(())
    }

    pub(crate) async fn send_scheduled_message_now(
        &self,
        SendScheduledParams { delay_id }: SendScheduledParams,
    ) -> Result<(), RpcError> {
        self.client()
            .update_delayed_event(delay_id, UpdateAction::Send, None)
            .await
            .or_failed(self.core(), "send_scheduled_message")?;
        Ok(())
    }

    pub(crate) async fn scheduled_messages(
        &self,
        room_id: Option<&OwnedRoomId>,
    ) -> Result<Vec<ScheduledMessageView>, RpcError> {
        let events = if self.delayed_events_support().await?.can_list() {
            self.client()
                .send(get_all_delayed_events::msc4140::Request::new())
                .await
                .or_failed(self.core(), "scheduled_messages")?
                .delayed_events
        } else {
            self.look_up_scheduled(room_id).await?
        };

        let mut messages: Vec<_> = events
            .into_iter()
            .filter(|item| item.event_type == ruma::events::TimelineEventType::RoomMessage)
            .filter(|item| item.finalized_ts.is_none())
            .filter(|item| room_id.is_none_or(|wanted| &item.room_id == wanted))
            .filter_map(|item| {
                let content = item
                    .content
                    .deserialize_as_unchecked::<RoomMessageEventContent>()
                    .ok()?;
                let delay_ms = u64::try_from(item.delay.as_millis()).unwrap_or(u64::MAX);
                let formatted = match &content.msgtype {
                    ruma::events::room::message::MessageType::Text(text) => text
                        .formatted
                        .as_ref()
                        .map(|formatted| formatted.body.clone()),
                    ruma::events::room::message::MessageType::Notice(notice) => notice
                        .formatted
                        .as_ref()
                        .map(|formatted| formatted.body.clone()),
                    ruma::events::room::message::MessageType::Emote(emote) => emote
                        .formatted
                        .as_ref()
                        .map(|formatted| formatted.body.clone()),
                    _ => None,
                };
                let (in_reply_to, thread_root) = replied_to(content.relates_to.as_ref());
                Some(ScheduledMessageView {
                    silent_reply: in_reply_to.is_some()
                        && content
                            .mentions
                            .as_ref()
                            .is_none_or(|mentions| mentions.user_ids.is_empty()),
                    in_reply_to,
                    thread_root,
                    delivery_ts: Some(u64::from(item.running_since.get()).saturating_add(delay_ms)),
                    body: content.body().to_owned(),
                    formatted,
                    delay_id: item.delay_id,
                    room_id: item.room_id,
                    delay_ms,
                })
            })
            .collect();
        messages.sort_by_key(|message| message.delivery_ts);
        Ok(messages)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_thread_fallback_is_not_a_reply() {
        let relation = |fallback: bool| {
            serde_json::from_value::<RoomMessageEventContent>(json!({
                "msgtype": "m.text", "body": "later",
                "m.relates_to": {
                    "rel_type": "m.thread", "event_id": "$root",
                    "m.in_reply_to": {"event_id": "$parent"},
                    "is_falling_back": fallback,
                },
            }))
            .unwrap()
            .relates_to
        };
        let root = OwnedEventId::try_from("$root").unwrap();
        let parent = OwnedEventId::try_from("$parent").unwrap();

        assert_eq!(
            replied_to(relation(true).as_ref()),
            (None, Some(root.clone()))
        );
        assert_eq!(
            replied_to(relation(false).as_ref()),
            (Some(parent), Some(root))
        );
    }

    #[test]
    fn attachment_content_keeps_the_wire_shape() {
        let mime: Mime = "image/png; charset=binary".parse().expect("mime");
        let url = OwnedMxcUri::from("mxc://example.org/abc");
        let info = AttachmentInfoView {
            width: Some(10),
            height: Some(20),
            duration_ms: Some(30),
            blurhash: Some("LEHV6n".to_owned()),
            ..AttachmentInfoView::default()
        };
        assert_eq!(
            serde_json::to_value(attachment_content(
                "a.png".to_owned(),
                &mime,
                url,
                7,
                info,
                true,
                Some("A cat")
            ))
            .unwrap(),
            json!({
                "msgtype": "m.image",
                "body": "a.png",
                "url": "mxc://example.org/abc",
                "info": {
                    "mimetype": "image/png",
                    "size": 7,
                    "w": 10,
                    "h": 20,
                    "duration": 30,
                    "xyz.amorgan.blurhash": "LEHV6n"
                },
                "page.codeberg.everypizza.msc4193.spoiler": true,
                "org.matrix.msc4581.media_annotations": {
                    "mxc://example.org/abc": {
                        "org.matrix.msc4581.alt": {"m.text": [{"body": "A cat"}]}
                    }
                }
            })
        );
    }
}
