import { expect, test } from 'vitest';
import type { TimelineItemView } from '#src/generated/protocol';

import { messageActionPolicy } from './message-action-policy';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

function item(overrides: Partial<TimelineItemView> = {}): TimelineItemView {
  return withRowFields({
    id: 'item',
    event_id: '$item',
    transaction_id: null,
    send_state: null,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar: null,
    timestamp: 0,
    content: {
      kind: 'message',
      body: 'hello',
      html: '<b>hello</b>',
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
    in_reply_to: null,
    thread_root: null,
    thread_summary: null,
    reactions: [],
    is_own: true,
    read_by: [],
    read_timestamps: {},
    per_message_profile: null,
    bundled_link_previews: [],
    link_previews_removed: null,
    shared_by: null,
    redacted_on_ban: null,
    mention: 'none',
    forwarded: null,
    forum_title: null,
    shield: null,
    ...overrides,
  });
}

function policy(
  overrides: Partial<TimelineItemView> = {},
  hasLinkPreviews = false,
  canViewRedacted = false
) {
  return messageActionPolicy({
    item: item(overrides),
    roomId: '!room:example.org',
    canPin: true,
    canRedactOwn: true,
    canRedactOthers: false,
    canViewRedacted,
    canRemoveRedactionReason: false,
    canToggleReaction: true,
    canMarkUnread: true,
    canReply: true,
    canEdit: true,
    canDelete: true,
    canOpenThread: true,
    canCopyLink: true,
    hasLinkPreviews,
    pinned: false,
    bookmarked: false,
    stealCount: 0,
  });
}

test('local sends expose only actions that do not require a server event', () => {
  const actions = policy({ event_id: null, transaction_id: 'local' });

  expect(actions.edit).toBe(true);
  expect(actions.editId).toBe('local');
  expect(actions.pin).toBe(false);
  expect(actions.bookmark).toBe(false);
  expect(actions.viewSource).toBe(false);
  expect(actions.reproxy).toBe(false);
});

test('forwarded messages cannot be edited', () => {
  const actions = policy({
    forwarded: {
      sender: null,
      content_valid: null,
      timestamp: 1,
      room_id: null,
      room_name: null,
      event_id: null,
    },
  });

  expect(actions.edit).toBe(false);
  expect(actions.reply).toBe(true);
});

test('policy centralizes ownership and permission gates', () => {
  const other = policy({ is_own: false });

  expect(other.edit).toBe(false);
  expect(other.redact).toBe(false);
  expect(other.report).toBe(true);
});

test('deleted content can be re-read only from a redacted server event', () => {
  const redacted = {
    kind: 'redacted',
    reason: null,
    redacted_by: '@mod:example.org',
    redaction_id: null,
    pruned: false,
  } as const;

  expect(policy({ content: redacted }, false, true).viewRedacted).toBe(true);
  expect(policy({ content: redacted }, false, false).viewRedacted).toBe(false);
  expect(policy({}, false, true).viewRedacted).toBe(false);
  expect(
    policy({ content: redacted, event_id: null, transaction_id: 'local' }, false, true).viewRedacted
  ).toBe(false);
});

const MEDIA_KINDS = ['image', 'video', 'audio', 'file'] as const;

function mediaContent(
  kind: (typeof MEDIA_KINDS)[number],
  caption: string | null = 'the code',
  html: string | null = null
): TimelineItemView['content'] {
  const common = {
    filename: 'main.rs',
    caption,
    html,
    edited: false,
    source: 'mxc://example.org/x',
    external_url: null,
    mime: 'text/x',
  };
  if (kind === 'image') {
    return {
      kind,
      ...common,
      width: null,
      height: null,
      size: null,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      alt: null,
      animated: null,
    };
  }
  if (kind === 'video') {
    return {
      kind,
      ...common,
      width: null,
      height: null,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      playback: null,
    };
  }
  if (kind === 'audio') {
    return { kind, ...common, duration_ms: null, waveform: null, voice: false, metadata: null };
  }
  return { kind, ...common, size: 128 };
}

test.each(MEDIA_KINDS)('an own %s message is edited through its caption', (kind) => {
  const actions = policy({ content: mediaContent(kind) });

  expect(actions.edit).toBe(true);
  expect(actions.mediaCaption).toBe(true);
  expect(actions.body).toBe('the code');
});

test('an attachment is not edited by someone else, nor once forwarded', () => {
  const content = mediaContent('file');

  expect(policy({ content, is_own: false }).edit).toBe(false);
  expect(
    policy({
      content,
      forwarded: {
        sender: null,
        content_valid: null,
        timestamp: 1,
        room_id: null,
        room_name: null,
        event_id: null,
      },
    }).edit
  ).toBe(false);
});

test('an attachment without a caption is still editable', () => {
  const actions = policy({ content: mediaContent('file', null) });

  expect(actions.edit).toBe(true);
  expect(actions.body).toBe('');
});

test('a formatted caption is kept when the attachment is edited', () => {
  const actions = policy({ content: mediaContent('file', 'the code', '<b>the code</b>') });

  expect(actions.edit).toBe(true);
  expect(actions.html).toBe('<b>the code</b>');
});

test('a gallery caption is not editable', () => {
  const actions = policy({
    content: { kind: 'gallery', body: 'set', html: 'set', items: [] },
  });

  expect(actions.edit).toBe(false);
  expect(actions.mediaCaption).toBe(false);
});

test('media and threaded events expose their respective actions', () => {
  const media = policy({
    content: {
      kind: 'image',
      edited: false,
      html: null,
      filename: 'photo.png',
      caption: null,
      source: 'mxc://example.org/photo',
      external_url: null,
      mime: 'image/png',
      width: null,
      height: null,
      size: null,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      alt: null,
      animated: null,
    },
    thread_root: '$root',
  });

  expect(media.download).toBe(true);
  expect(media.reproxy).toBe(true);
  expect(
    policy({
      content: {
        kind: 'sticker',
        body: 's',
        source: 'mxc://x/y',
        mime: null,
        width: null,
        height: null,
      },
    }).reproxy
  ).toBe(false);
  expect(media.openThread).toBe(true);
  expect(media.threadTarget).toBe('$root');
  expect(media.copyText).toBe(true);
});

test('only the sender can remove embeds, and only while there are some', () => {
  expect(policy({}, true).removeLinkPreviews).toBe(true);
  expect(policy({}, false).removeLinkPreviews).toBe(false);
  expect(policy({ is_own: false }, true).removeLinkPreviews).toBe(false);
  expect(policy({ link_previews_removed: true }, true).removeLinkPreviews).toBe(false);
  expect(policy({ event_id: null, transaction_id: 'local' }, true).removeLinkPreviews).toBe(false);
});

test.each(['m.annotation', 'm.replace'])('cannot react to a %s event', (relType) => {
  const actions = policy({
    content: {
      kind: 'hidden_event',
      event_type: 'com.example.custom',
      content: { 'm.relates_to': { rel_type: relType, event_id: '$original' } },
      redacts: null,
    },
    reactions: [{ key: '👍', senders: ['@alice:example.org'] }],
  });

  expect(actions.react).toBe(false);
  expect(actions.viewReactions).toBe(false);
});

test('cannot react to a redacted message', () => {
  const actions = policy({
    content: {
      kind: 'redacted',
      reason: null,
      redacted_by: null,
      redaction_id: null,
      pruned: false,
    },
    reactions: [{ key: '👍', senders: ['@alice:example.org'] }],
  });

  expect(actions.react).toBe(false);
  expect(actions.viewReactions).toBe(false);
});

test.each(['m.thread', 'm.reference', null])('can react to a %s relation', (relType) => {
  const actions = policy({
    content: {
      kind: 'hidden_event',
      event_type: 'com.example.custom',
      content: { 'm.relates_to': { rel_type: relType, event_id: '$original' } },
      redacts: null,
    },
  });

  expect(actions.react).toBe(true);
});

test('edited messages can still be annotated through their original event', () => {
  const actions = policy({
    content: {
      kind: 'message',
      body: 'edited',
      html: 'edited',
      msgtype: 'text',
      edited: true,
      jumbo: null,
    },
  });

  expect(actions.react).toBe(true);
  expect(actions.eventId).toBe('$item');
});
