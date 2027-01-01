use itertools::Itertools;
use matrix_sdk::ruma::api::client::authenticated_media::get_media_preview;
use matrix_sdk::ruma::events::room::ImageInfo;
use matrix_sdk::ruma::events::sticker::StickerEventContent;
use matrix_sdk::ruma::{OwnedEventId, OwnedMxcUri, OwnedRoomId, OwnedUserId};
use matrix_sdk_ui::timeline::{Error as TimelineError, RedactError, TimelineEventItemId};
use sable_macros::rpc;
use serde::Serialize;

use crate::calendar_view::CalendarSignal;
use crate::link_previews::bundled_link_previews;
use crate::link_previews::preview_refused;
use crate::link_previews::url_preview;
use crate::outgoing::IMAGE_SOURCE_PACKS;
use crate::outgoing::REACTION_SHORTCODE;
use crate::outgoing::empty_mentions;
use crate::outgoing::ensure_empty_mentions;
use crate::outgoing::extra_content;
use crate::outgoing::forum_title_value;
use crate::outgoing::image_source_pack_extra;
use crate::outgoing::image_source_pack_references;
use crate::outgoing::message_extra_content;
use crate::outgoing::reaction_shortcode;
use crate::outgoing::sticker_info;
use crate::outgoing::{gif_content, location_content, message_content};
use crate::protocol::{
    DearrowOptionsView, GestureView, ImageSourcePackReferenceView, ImageSourcePackView,
    LinkEmbedView, MessageKind, PackImageInfoView, PerMessageProfileView, ReactionGroup,
    ReactionShortcodeView, RpcCode, RpcError, ScheduledMessageView, SubscriptionId, UrlPreviewView,
};
use crate::{ResultExt, SignedIn, view};
use sable_link_preview::BUNDLED_LINK_PREVIEWS;
use sable_link_preview::LEGACY_BUNDLED_LINK_PREVIEWS;

pub use crate::messages::EditParams;
pub use crate::scheduled::{CancelScheduledParams, ScheduleAttachmentParams, SendScheduledParams};

domain! {
    send,
    send_raw_event,
    send_redaction,
    send_sticker,
    send_gif,
    remove_link_previews,
    reprofile,
    edit,
    redact,
    delete_thread,
    bulk_redact,
    react,
    send_location,
    forward,
    report,
    retry_send,
    cancel_send,
    schedule,
    schedule_attachment,
    scheduled,
    cancel_scheduled,
    send_scheduled,
    create_poll,
    vote_poll,
    end_poll,
    send_gesture,
    url_preview,
    link_embed,
    prepare_preview_images,
    event_reactions,
    reaction_shortcodes,
    reaction_event_ids,
    redact_reaction,
    frequent_reactions,
    remember_emoji,
    recent_stickers,
    remember_sticker,
    set_typing,
    prepare_to_encrypt,
    media_config,
}

// The local echo arrives on the timeline diff stream.
#[rpc(foreground)]
async fn send(
    session: &SignedIn,
    room_id: OwnedRoomId,
    body: String,
    #[serde(default)] formatted: Option<String>,
    #[serde(default)] kind: MessageKind,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)]
    /// Replying inside a thread needs no extra field: the SDK infers the
    /// thread from the replied-to event.
    in_reply_to: Option<OwnedEventId>,
    #[serde(default)] mentions: Vec<OwnedUserId>,
    #[serde(default)] mentions_room: bool,
    #[serde(default)] silent_reply: bool,
    #[serde(default)] persona: Option<PerMessageProfileView>,
    #[serde(default)] link_previews: Vec<UrlPreviewView>,
    #[serde(default)] no_link_previews: bool,
    #[serde(default)] image_source_packs: Vec<ImageSourcePackReferenceView>,
    #[serde(default)] mut bot_command: Option<serde_json::Value>,
    #[serde(default)] forum_title: Option<String>,
) -> Result<(), RpcError> {
    let _order = session.send_order(&room_id).await;
    let timeline = session.timeline_for(&room_id, thread_root.as_ref()).await?;
    let (body, formatted, persona) = match persona {
        Some(persona) => {
            let (body, formatted, persona) =
                crate::personas::outgoing_with_fallback(body, formatted, &persona);
            (body, formatted, Some(persona))
        }
        None => (body, formatted, None),
    };
    let content = message_content(body, formatted, kind, mentions, mentions_room);

    let reply = session
        .outgoing_reply(&room_id, in_reply_to, thread_root.as_ref(), silent_reply)
        .await?;
    let content = session
        .with_reply(&room_id, content, reply, "send_reply")
        .await?;

    let had_previews = !link_previews.is_empty();
    let link_previews: Vec<_> = link_previews
        .into_iter()
        .filter(|preview| {
            !no_link_previews
                && view::is_preview_url(&preview.url)
                && content.body().contains(&preview.url)
        })
        .unique_by(|preview| preview.url.clone())
        .collect();
    let opt_out = (no_link_previews || (had_previews && link_previews.is_empty()))
        .then(|| serde_json::Value::Array(Vec::new()));
    let images = session.send_preview_images(&room_id, &link_previews).await;
    if let Some(command) = &mut bot_command {
        crate::bot_commands::route_rooms(session.client(), command).await;
    }
    let extra = extra_content(
        persona.as_ref().map(crate::personas::profile_extra_content),
        [
            (
                BUNDLED_LINK_PREVIEWS,
                bundled_link_previews(&link_previews, &images, true).or_else(|| opt_out.clone()),
            ),
            (
                LEGACY_BUNDLED_LINK_PREVIEWS,
                bundled_link_previews(&link_previews, &images, false).or_else(|| opt_out.clone()),
            ),
            (
                IMAGE_SOURCE_PACKS,
                image_source_pack_references(&image_source_packs),
            ),
            (crate::bot_commands::COMMAND_FIELD, bot_command),
            (view::FORUM_TITLE, forum_title_value(forum_title)),
        ],
    );
    timeline
        .send_with_extra_content(content.into(), extra)
        .await
        .or_failed(session.core(), "send_message")?;

    Ok(())
}

#[rpc(foreground)]
async fn send_raw_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    mut content: serde_json::Value,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<String, RpcError> {
    ensure_empty_mentions(&mut content);
    if let Some(profile) = persona.as_ref() {
        crate::personas::stamp_profile(&mut content, &crate::personas::without_fallback(profile));
    }
    let response = session
        .room(&room_id)?
        .send_raw(&event_type, content)
        .await
        .or_failed(session.core(), "send_raw_event")?;

    Ok(response.response.event_id.to_string())
}

#[rpc]
async fn send_redaction(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] reason: Option<String>,
) -> Result<String, RpcError> {
    let response = session
        .room(&room_id)?
        .redact(&event_id, reason.as_deref(), None)
        .await
        .or_failed(session.core(), "send_redaction")?;
    Ok(response.event_id.to_string())
}

#[rpc(foreground)]
async fn send_sticker(
    session: &SignedIn,
    room_id: OwnedRoomId,
    url: String,
    body: String,
    #[serde(default)] info: Option<PackImageInfoView>,
    #[serde(default)] source_pack: Option<ImageSourcePackView>,
    #[serde(default)] in_reply_to: Option<OwnedEventId>,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<(), RpcError> {
    let _order = session.send_order(&room_id).await;
    let url = OwnedMxcUri::from(url);
    if url.parts().is_err() {
        return Err(RpcCode::InvalidMedia.into());
    }
    let source = image_source_pack_extra(url.as_str(), source_pack);

    let timeline = session.timeline_for(&room_id, thread_root.as_ref()).await?;
    let mut content = StickerEventContent::new(body, sticker_info(info), url);

    content.relates_to = session
        .outgoing_reply(&room_id, in_reply_to, thread_root.as_ref(), false)
        .await?
        .map(|reply| reply.relation());

    let extra = extra_content(
        crate::personas::persona_extra(persona.as_ref()),
        [
            (IMAGE_SOURCE_PACKS, source),
            ("m.mentions", Some(empty_mentions())),
        ],
    );
    timeline
        .send_with_extra_content(content.into(), extra)
        .await
        .or_failed(session.core(), "send_sticker")?;

    Ok(())
}

#[rpc(foreground)]
async fn send_gif(
    session: &SignedIn,
    room_id: OwnedRoomId,
    /// `mxc://` only; the core rejects anything else.
    url: String,
    body: String,
    #[serde(default)] width: Option<u32>,
    height: Option<u32>,
    mimetype: String,
    #[serde(default)] size: Option<u32>,
    #[serde(default)] in_reply_to: Option<OwnedEventId>,
    #[serde(default)] silent_reply: bool,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<(), RpcError> {
    let url = OwnedMxcUri::from(url);
    if url.parts().is_err() {
        return Err(RpcCode::InvalidMedia.into());
    }

    let mut info = ImageInfo::new();
    info.width = width.map(Into::into);
    info.height = height.map(Into::into);
    info.mimetype = Some(mimetype);
    info.size = size.map(Into::into);
    let _order = session.send_order(&room_id).await;
    let timeline = session.timeline_for(&room_id, thread_root.as_ref()).await?;
    let content = gif_content(body, url, info);

    let reply = session
        .outgoing_reply(&room_id, in_reply_to, thread_root.as_ref(), silent_reply)
        .await?;
    let content = session
        .with_reply(&room_id, content, reply, "send_gif_reply")
        .await?;
    timeline
        .send_with_extra_content(
            content.into(),
            crate::personas::persona_extra(persona.as_ref()),
        )
        .await
        .or_failed(session.core(), "send_gif")?;

    Ok(())
}

#[rpc]
async fn remove_link_previews(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] thread_root: Option<OwnedEventId>,
) -> Result<(), RpcError> {
    Box::pin(session.remove_link_previews(&room_id, &event_id, thread_root.as_ref())).await
}

#[rpc]
async fn reprofile(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<(), RpcError> {
    Box::pin(session.reprofile_message(&room_id, &event_id, thread_root.as_ref(), persona.as_ref()))
        .await
}

#[rpc]
async fn edit(session: &SignedIn, params: EditParams) -> Result<(), RpcError> {
    session.edit_message(params).await
}

#[rpc]
async fn redact(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] reason: Option<String>,
    #[serde(default)] thread_root: Option<OwnedEventId>,
) -> Result<(), RpcError> {
    let redacted = session
        .timeline_for(&room_id, thread_root.as_ref())
        .await?
        .redact(
            &TimelineEventItemId::EventId(event_id.clone()),
            reason.as_deref(),
        )
        .await;
    match redacted {
        Err(TimelineError::RedactError(RedactError::ItemNotFound(_))) => {
            session
                .room(&room_id)?
                .redact(&event_id, reason.as_deref(), None)
                .await
                .or_failed(session.core(), "redact")?;
        }
        other => other.or_failed(session.core(), "redact")?,
    }
    session.signal(CalendarSignal::Redacted {
        room_id: room_id.clone(),
        event_id: event_id.clone(),
    });

    if let Err(error) = session
        .redact_edits(&room_id, &event_id, reason.as_deref())
        .await
    {
        tracing::warn!(?error, "edits of a deleted message were not redacted");
    }
    Ok(())
}

#[rpc]
async fn delete_thread(
    session: &SignedIn,
    room_id: OwnedRoomId,
    root_event_id: OwnedEventId,
    #[serde(default)] reason: Option<String>,
) -> Result<(), RpcError> {
    session
        .delete_thread(&room_id, &root_event_id, reason.as_deref())
        .await
}

#[rpc]
async fn bulk_redact(
    session: &SignedIn,
    room_id: OwnedRoomId,
    senders: Vec<String>,
    after_ts: u64,
    event_types: Vec<String>,
    #[serde(default)] reason: Option<String>,
) -> Result<u32, RpcError> {
    session
        .bulk_redact(
            &room_id,
            &senders,
            after_ts,
            &event_types,
            false,
            reason.as_deref(),
        )
        .await
}

#[rpc]
async fn react(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    key: String,
    #[serde(default)] source_pack: Option<ImageSourcePackView>,
    #[serde(default)] shortcode: Option<String>,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] subscription: Option<SubscriptionId>,
) -> Result<(), RpcError> {
    session.ensure_reaction_target(&room_id, &event_id).await?;
    let timeline = session
        .subscribed_timeline(&room_id, thread_root.as_ref(), subscription)
        .await?;
    let shortcode =
        match shortcode.or_else(|| source_pack.as_ref().map(|source| source.shortcode.clone())) {
            Some(shortcode) => Some(shortcode),
            None => {
                session
                    .known_reaction_shortcode(&room_id, &event_id, &key)
                    .await
            }
        };
    let shortcode = reaction_shortcode(&key, shortcode.as_deref());
    let source = image_source_pack_extra(&key, source_pack);
    let mentions = source.is_some().then(empty_mentions);
    let extra = extra_content(
        None,
        [
            (IMAGE_SOURCE_PACKS, source),
            (REACTION_SHORTCODE, shortcode),
            ("m.mentions", mentions),
        ],
    );
    let added = if timeline.item_by_event_id(&event_id).await.is_some() {
        timeline
            .toggle_reaction_with_extra_content(
                &TimelineEventItemId::EventId(event_id),
                &key,
                extra,
            )
            .await
            .or_failed(session.core(), "react")?
    } else {
        session
            .toggle_reaction_outside_timeline(&room_id, &event_id, &key, extra)
            .await?
    };
    if added && let Err(error) = session.remember_reaction(&key).await {
        tracing::warn!("reaction history could not be saved: {error:?}");
    }

    Ok(())
}

#[rpc(foreground)]
async fn send_location(
    session: &SignedIn,
    room_id: OwnedRoomId,
    body: String,
    geo_uri: String,
    #[serde(default)] in_reply_to: Option<OwnedEventId>,
    #[serde(default)] silent_reply: bool,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<(), RpcError> {
    if view::geo_coordinates(&geo_uri).is_none() {
        return Err(RpcCode::InvalidLocation.into());
    }
    let _order = session.send_order(&room_id).await;
    let timeline = session.timeline_for(&room_id, thread_root.as_ref()).await?;
    let content = location_content(body, geo_uri);
    let reply = session
        .outgoing_reply(&room_id, in_reply_to, thread_root.as_ref(), silent_reply)
        .await?;
    let content = session
        .with_reply(&room_id, content, reply, "send_location")
        .await?;
    timeline
        .send_with_extra_content(
            content.into(),
            crate::personas::persona_extra(persona.as_ref()),
        )
        .await
        .or_failed(session.core(), "send_location")?;

    Ok(())
}

#[rpc]
async fn forward(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    to_room_id: OwnedRoomId,
    #[serde(default)] include_metadata: Option<bool>,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<(), RpcError> {
    session
        .forward_message(
            &room_id,
            &event_id,
            &to_room_id,
            persona.as_ref(),
            include_metadata.unwrap_or(true),
        )
        .await
}

#[rpc]
async fn report(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] reason: Option<String>,
) -> Result<(), RpcError> {
    session.report_message(&room_id, event_id, reason).await
}

#[rpc]
async fn retry_send(
    session: &SignedIn,
    room_id: OwnedRoomId,
    transaction_id: String,
) -> Result<(), RpcError> {
    let client = session.client();
    if !session.core().sync_paused() {
        client.send_queue().set_enabled(true).await;
    }

    session
        .local_echo(&room_id, &transaction_id)
        .await?
        .unwedge()
        .await
        .or_failed(session.core(), "retry_send")
}

/// A local echo is not on the server, so it cannot be redacted.
// Returns false when there was no such echo left to discard.
#[rpc]
async fn cancel_send(
    session: &SignedIn,
    room_id: OwnedRoomId,
    transaction_id: String,
) -> Result<bool, RpcError> {
    let cancelled = session
        .local_echo(&room_id, &transaction_id)
        .await?
        .abort()
        .await
        .or_failed(session.core(), "cancel_send")?;

    let client = session.client();
    if !session.core().sync_paused() {
        client.send_queue().set_enabled(true).await;
    }

    Ok(cancelled)
}

#[rpc]
async fn schedule(
    session: &SignedIn,
    room_id: OwnedRoomId,
    body: String,
    #[serde(default)] formatted: Option<String>,
    delay_ms: u64,
    #[serde(default)] persona: Option<PerMessageProfileView>,
    #[serde(default)] in_reply_to: Option<OwnedEventId>,
    #[serde(default)] silent_reply: bool,
    #[serde(default)] thread_root: Option<OwnedEventId>,
) -> Result<String, RpcError> {
    let content = message_content(body, formatted, MessageKind::Text, Vec::new(), false);
    let reply = session
        .outgoing_reply(&room_id, in_reply_to, thread_root.as_ref(), silent_reply)
        .await?;
    let content = session
        .with_reply(&room_id, content, reply, "schedule_reply")
        .await?;
    session
        .schedule_message(&room_id, content, delay_ms, persona.as_ref())
        .await
}

#[rpc]
async fn schedule_attachment(
    session: &SignedIn,
    params: ScheduleAttachmentParams,
) -> Result<String, RpcError> {
    session.schedule_attachment(params).await
}

#[rpc]
async fn scheduled(
    session: &SignedIn,
    #[serde(default)] room_id: Option<OwnedRoomId>,
) -> Result<Vec<ScheduledMessageView>, RpcError> {
    session.scheduled_messages(room_id.as_ref()).await
}

#[rpc]
async fn cancel_scheduled(
    session: &SignedIn,
    params: CancelScheduledParams,
) -> Result<(), RpcError> {
    session.cancel_scheduled_message(params).await
}

#[rpc]
async fn send_scheduled(session: &SignedIn, params: SendScheduledParams) -> Result<(), RpcError> {
    session.send_scheduled_message_now(params).await
}

/// MSC3381.
#[rpc]
async fn create_poll(
    session: &SignedIn,
    room_id: OwnedRoomId,
    question: String,
    answers: Vec<String>,
    /// Withholds the tally until the poll closes.
    undisclosed: bool,
    max_selections: u32,
    #[serde(default)] thread_root: Option<OwnedEventId>,
    #[serde(default)] persona: Option<PerMessageProfileView>,
) -> Result<(), RpcError> {
    let content = crate::polls::start(&question, &answers, undisclosed, max_selections)
        .ok_or(RpcCode::InvalidPoll)?;
    let content = ruma::events::poll::unstable_start::UnstablePollStartEventContent::from(content);

    let _order = session.send_order(&room_id).await;
    session
        .timeline_for(&room_id, thread_root.as_ref())
        .await?
        .send_with_extra_content(content.into(), message_extra_content(persona.as_ref()))
        .await
        .or_failed(session.core(), "create_poll")?;

    Ok(())
}

/// Replaces any earlier vote by this account. An empty selection abstains.
#[rpc]
async fn vote_poll(
    session: &SignedIn,
    room_id: OwnedRoomId,
    /// The poll's start event.
    event_id: OwnedEventId,
    /// The ids of the chosen answers.
    answers: Vec<String>,
    #[serde(default)] thread_root: Option<OwnedEventId>,
) -> Result<(), RpcError> {
    let content = ruma::events::poll::unstable_response::UnstablePollResponseEventContent::new(
        answers, event_id,
    );

    session
        .timeline_for(&room_id, thread_root.as_ref())
        .await?
        .send_with_extra_content(content.into(), message_extra_content(None))
        .await
        .or_failed(session.core(), "vote_poll")?;

    Ok(())
}

/// Irreversible.
#[rpc]
async fn end_poll(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    #[serde(default)] thread_root: Option<OwnedEventId>,
) -> Result<(), RpcError> {
    let content = ruma::events::poll::unstable_end::UnstablePollEndEventContent::new(
        "The poll has closed.",
        event_id,
    );

    session
        .timeline_for(&room_id, thread_root.as_ref())
        .await?
        .send_with_extra_content(content.into(), message_extra_content(None))
        .await
        .or_failed(session.core(), "end_poll")?;

    Ok(())
}

#[rpc(foreground)]
async fn send_gesture(
    session: &SignedIn,
    room_id: OwnedRoomId,
    gesture: GestureView,
    #[serde(default)] target: Option<OwnedUserId>,
) -> Result<(), RpcError> {
    session
        .send_gesture(&room_id, gesture, target.as_ref())
        .await
}

/// Uploads the images of previews shown in the composer, so sending one does not wait on them.
#[rpc]
fn prepare_preview_images(
    session: &SignedIn,
    room_id: OwnedRoomId,
    previews: Vec<UrlPreviewView>,
) -> Result<(), RpcError> {
    let prepared = session.clone();
    session.track_session_task(async move {
        prepared.prepare_preview_images(&room_id, &previews).await;
    });
    Ok(())
}

#[rpc]
async fn link_embed(
    session: &SignedIn,
    url: String,
    service: String,
    tunnel: bool,
    dearrow: Option<DearrowOptionsView>,
) -> Result<Option<LinkEmbedView>, RpcError> {
    session.link_embed(&service, &url, tunnel, dearrow).await
}

#[rpc]
async fn url_preview(
    session: &SignedIn,
    url: String,
    #[serde(default)] client: bool,
    #[serde(default)] service: Option<String>,
    #[serde(default)] tunnel: bool,
) -> Result<Option<UrlPreviewView>, RpcError> {
    if client {
        let Some(base) = service else {
            return Ok(None);
        };
        if tunnel {
            return session.tunnel_preview(&base, &url).await;
        }
        let data = crate::link_previews::soliditas_preview(&base, &url).await?;
        return Ok(data.and_then(|data| url_preview(url, &data)));
    }

    let sent = session
        .client()
        .send(get_media_preview::v1::Request::new(url.clone()))
        .await;

    let response = match sent {
        Ok(response) => response,
        Err(error) if preview_refused(&error) => {
            tracing::info!(context = "url_preview", "the homeserver refused the url");
            return Ok(None);
        }
        Err(error) => return Err(session.core().rpc_error("url_preview", &error)),
    };

    Ok(response
        .data
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw.get()).ok())
        .and_then(|data| url_preview(url, &data)))
}

#[rpc]
async fn frequent_reactions(
    session: &SignedIn,
    #[serde(default)] legacy: Option<serde_json::Value>,
    #[serde(default)] recent: Vec<String>,
) -> Result<Vec<String>, RpcError> {
    session.frequent_reactions(legacy, &recent).await
}

#[rpc]
async fn remember_emoji(session: &SignedIn, key: String) -> Result<(), RpcError> {
    session.remember_reaction(&key).await
}

#[rpc]
async fn recent_stickers(
    session: &SignedIn,
    sync: bool,
    #[serde(default)] legacy: Vec<String>,
    #[serde(default)] synced: Option<Vec<String>>,
) -> Result<Vec<sable_model::emote_picker::RecentUse>, RpcError> {
    session
        .recent_stickers(sync, &legacy, synced.as_deref())
        .await
}

#[rpc]
async fn remember_sticker(session: &SignedIn, key: String, sync: bool) -> Result<(), RpcError> {
    session.remember_sticker(&key, sync).await
}

#[rpc]
async fn event_reactions(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
) -> Result<Vec<ReactionGroup>, RpcError> {
    session.event_reactions(&room_id, &event_id).await
}

#[rpc]
async fn reaction_shortcodes(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
) -> Result<Vec<ReactionShortcodeView>, RpcError> {
    session.reaction_shortcodes(&room_id, &event_id).await
}

#[rpc]
async fn reaction_event_ids(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    key: String,
    sender: OwnedUserId,
) -> Result<Vec<String>, RpcError> {
    let ids = session
        .reaction_event_ids(&room_id, &event_id, &key, &sender)
        .await?;
    Ok(ids.into_iter().map(String::from).collect())
}

#[rpc]
async fn redact_reaction(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
    key: String,
    sender: OwnedUserId,
) -> Result<(), RpcError> {
    let room = session.room(&room_id)?;
    for id in session
        .reaction_event_ids(&room_id, &event_id, &key, &sender)
        .await?
    {
        room.redact(&id, None, None)
            .await
            .or_failed(session.core(), "redact_reaction")?;
    }
    Ok(())
}

/// The server expires it by itself, so a missed `false` is not fatal.
#[rpc]
async fn set_typing(
    session: &SignedIn,
    room_id: OwnedRoomId,
    typing: bool,
) -> Result<(), RpcError> {
    let room = session.room(&room_id)?;
    if room.state() != matrix_sdk::RoomState::Joined {
        return Ok(());
    }
    room.typing_notice(typing)
        .await
        .or_failed(session.core(), "set_typing")
}

#[rpc(foreground)]
async fn prepare_to_encrypt(session: &SignedIn, room_id: OwnedRoomId) -> Result<(), RpcError> {
    let room = session.room(&room_id)?;
    if room.state() != matrix_sdk::RoomState::Joined {
        return Ok(());
    }
    Box::pin(room.prepare_to_encrypt())
        .await
        .or_failed(session.core(), "prepare_to_encrypt")
}

/// A struct rather than a bare `u64`, which the TypeScript export refuses.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct MediaConfigOk {
    pub upload_size: Option<u64>,
}

#[rpc]
async fn media_config(session: &SignedIn) -> Result<MediaConfigOk, RpcError> {
    Ok(MediaConfigOk {
        upload_size: session.max_upload_size().await?,
    })
}
