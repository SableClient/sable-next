import type { Attachment, Gallery } from './index';

export function attachmentRequest(attachment: Omit<Attachment, 'bytes' | 'thumbnail'>) {
  return {
    room_id: attachment.roomId,
    filename: attachment.filename,
    mime: attachment.mime,
    caption: attachment.caption ?? null,
    formatted_caption: attachment.formattedCaption ?? null,
    mentions: attachment.mentions ?? [],
    mentions_room: attachment.mentionsRoom ?? false,
    in_reply_to: attachment.inReplyTo ?? null,
    silent_reply: attachment.silentReply ?? false,
    info: attachment.info ?? null,
    thread_root: attachment.threadRoot ?? null,
    persona: attachment.persona ?? null,
    spoiler: attachment.spoiler ?? false,
    alt: attachment.alt ?? null,
  };
}

export function galleryRequest(gallery: Gallery) {
  return {
    room_id: gallery.roomId,
    attachments: gallery.attachments.map(
      ({ filename, mime, info = null, spoiler = false, alt = null }) => ({
        filename,
        mime,
        info,
        spoiler,
        alt,
      })
    ),
    caption: gallery.caption ?? null,
    formatted_caption: gallery.formattedCaption ?? null,
    mentions: gallery.mentions ?? [],
    mentions_room: gallery.mentionsRoom ?? false,
    in_reply_to: gallery.inReplyTo ?? null,
    silent_reply: gallery.silentReply ?? false,
    thread_root: gallery.threadRoot ?? null,
    persona: gallery.persona ?? null,
  };
}
