// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemView, UrlPreviewView } from '#src/generated/protocol';
import { previewWhitelistEntry } from '#lib/features/room/media/link-preview.js';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { PersonaStore } from '#lib/personas/personas.svelte.js';
import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';

import { clearDrafts, writeEdit } from '#lib/composer/composer-drafts.svelte.js';
import { ScheduledOriginalKept } from '#lib/features/composer/send-failure.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { composerSchema } from '#lib/features/composer/editor/schema.js';
import { SlashError } from '#lib/features/composer/slash-commands.js';
import { parseJoinAddress } from '#lib/rooms/join-address.js';
import { findOrJoinState } from '#lib/ui/find-or-join-state.svelte.js';
import * as runtime from '#lib/config/runtime-config.js';

import * as messagesApi from '#lib/core/api/messages.svelte.js';

import { Conversation } from './conversation.svelte';

vi.mock('#lib/core/api/messages.svelte.js', () => ({ sendMessage: vi.fn(), editMessage: vi.fn() }));
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { testPersona } from '#lib/personas/persona.ts';

const ROOM = '!room:example.org';

afterEach(() => {
  vi.restoreAllMocks();
  clearDrafts();
  for (const key of [
    'personaProxying',
    'reuploadGifs',
    'sedEdits',
    'inlineEditing',
    'encryptedUrlPreviews',
  ] as const) {
    setPreference(key, false);
  }
});

function item(eventId: string, sender: string): TimelineItemView {
  return withRowFields({
    id: eventId,
    event_id: eventId,
    sender,
    sender_name: 'Ana',
    reactions: [],
    content: { kind: 'message', body: 'Hello', html: '<p>Hello</p>' },
  } as unknown as TimelineItemView);
}

function setup(
  items: TimelineItemView[],
  userId: string,
  store: Partial<PersonaStore> = {},
  beforeSend?: () => Promise<void>,
  threadRoot: string | null = null,
  canRedactOwn?: () => boolean,
  findItem?: (eventId: string) => TimelineItemView | undefined,
  roomId: () => string = () => ROOM
) {
  const sendMessage = vi.fn((..._args: unknown[]) => Promise.resolve());
  const editMessage = vi.fn((..._args: unknown[]) => Promise.resolve());
  vi.mocked(messagesApi.sendMessage).mockImplementation((_rpc, ...args) => sendMessage(...args));
  vi.mocked(messagesApi.editMessage).mockImplementation((_rpc, ...args) => editMessage(...args));
  const sendAttachment = vi.fn(() => Promise.resolve());
  const sendGallery = vi.fn(() => Promise.resolve());
  const sendGif = vi.fn(() => Promise.resolve());
  const sendLocation = vi.fn(() => Promise.resolve());
  const createPoll = vi.fn(() => Promise.resolve());
  const votePoll = vi.fn(() => Promise.resolve());
  const endPoll = vi.fn(() => Promise.resolve());
  const sendSticker = vi.fn(() => Promise.resolve());
  const schedule = vi.fn(() => Promise.resolve('delay'));
  const sendGesture = vi.fn(() => Promise.resolve());
  const toggleReaction = vi.fn(() => Promise.resolve());
  const urlPreview = vi.fn((): Promise<UrlPreviewView | null> => Promise.resolve(null));
  const preparePreviewImages = vi.fn(() => Promise.resolve(null));
  const setTyping = vi.fn((..._args: unknown[]) => Promise.resolve());
  const prepareToEncrypt = vi.fn((..._args: unknown[]) => Promise.resolve());
  const core = {
    session: { user_id: userId },
    media: {
      sendAttachment,
      sendGallery,
    },
    rpc: {
      messages: {
        sendGif,
        sendLocation,
        createPoll,
        votePoll,
        endPoll,
        sendSticker,
        schedule,
        sendGesture,
        react: toggleReaction,
        urlPreview,
        preparePreviewImages,
        setTyping,
        prepareToEncrypt,
      },
      account: {},
    },
  } as unknown as CoreClient;
  const stub = {
    personas: [],
    selectionFor: () => null,
    disabledIn: () => false,
    select: () => Promise.resolve(),
    save: () => Promise.resolve(),
    ready: () => Promise.resolve(),
    ...store,
  };
  const personas = {
    ...stub,
    associationFor: (id: string) =>
      stub.disabledIn(id) ? false : (stub.selectionFor(id) ?? undefined),
  } as unknown as PersonaStore;
  const timeline = { items, aggregations: [], subscriptionId: 7 } as unknown as RoomTimeline;

  return {
    sendMessage,
    editMessage,
    sendAttachment,
    sendGallery,
    sendGif,
    sendLocation,
    createPoll,
    votePoll,
    endPoll,
    sendSticker,
    schedule,
    sendGesture,
    toggleReaction,
    urlPreview,
    preparePreviewImages,
    setTyping,
    prepareToEncrypt,
    timeline,
    conversation: new Conversation({
      core,
      personas,
      timeline,
      roomId,
      beforeSend,
      threadRoot,
      canRedactOwn,
      findItem,
    }),
  };
}

test('quick reactions resume live before choosing the latest message', async () => {
  const live = Promise.withResolvers<undefined>();
  const fixture = setup(
    [item('$old', '@ana:example.org')],
    '@kris:example.org',
    {},
    () => live.promise
  );
  const reacting = fixture.conversation.quickReact(ROOM, '😂');
  expect(fixture.toggleReaction).not.toHaveBeenCalled();
  fixture.timeline.items = [
    item('$latest', '@ana:example.org'),
    withRowFields({
      ...item('$state', '@ana:example.org'),
      content: { kind: 'state_event' },
    } as TimelineItemView),
    { ...item('$pending', '@kris:example.org'), event_id: null },
    withRowFields({
      ...item('$redacted', '@ana:example.org'),
      content: {
        kind: 'redacted',
        reason: null,
        redacted_by: null,
        redaction_id: null,
        pruned: false,
      },
    }),
  ];
  live.resolve(undefined);
  await reacting;
  expect(fixture.toggleReaction).toHaveBeenCalledWith({
    room_id: ROOM,
    event_id: '$latest',
    key: '😂',
    source_pack: null,
    shortcode: null,
    thread_root: null,
    subscription: 7,
    persona: null,
  });
  expect(fixture.sendMessage).not.toHaveBeenCalled();
});

test.each(['', '#alias:example.org', 'room'])(
  'typing is not announced to %j, which is not a room id',
  async (target) => {
    const fixture = setup([], '@kris:example.org');
    await fixture.conversation.setTyping(target, true);
    expect(fixture.setTyping).not.toHaveBeenCalled();
  }
);

test('typing is announced to a room id', async () => {
  const fixture = setup([], '@kris:example.org');
  await fixture.conversation.setTyping(ROOM, true);
  expect(fixture.setTyping).toHaveBeenCalledWith({ room_id: ROOM, typing: true });
});

test('typing prepares the room key once a minute per room', async () => {
  vi.useFakeTimers();
  try {
    const fixture = setup([], '@kris:example.org');
    await fixture.conversation.setTyping(ROOM, true);
    await fixture.conversation.setTyping(ROOM, true);
    await fixture.conversation.setTyping(ROOM, false);
    expect(fixture.prepareToEncrypt).toHaveBeenCalledTimes(1);
    expect(fixture.prepareToEncrypt).toHaveBeenCalledWith({ room_id: ROOM });

    vi.advanceTimersByTime(60_000);
    await fixture.conversation.setTyping(ROOM, true);
    expect(fixture.prepareToEncrypt).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test('quick reactions do nothing in an empty room', async () => {
  const fixture = setup([], '@kris:example.org');
  await fixture.conversation.quickReact(ROOM, '😂');
  expect(fixture.toggleReaction).not.toHaveBeenCalled();
});

test.each(['message', 'image', 'sticker', 'unable_to_decrypt'] as const)(
  'quick reactions target the latest %s',
  async (kind) => {
    const latest = withRowFields({
      ...item('$latest', '@ana:example.org'),
      content: { kind },
    } as TimelineItemView);
    const fixture = setup([item('$old', '@ana:example.org'), latest], '@kris:example.org');
    await fixture.conversation.quickReact(ROOM, '😂');
    expect(fixture.toggleReaction).toHaveBeenCalledWith({
      room_id: ROOM,
      event_id: '$latest',
      key: '😂',
      source_pack: null,
      shortcode: null,
      thread_root: null,
      subscription: 7,
      persona: null,
    });
  }
);

test('quick reactions in a thread target its latest message and preserve the source pack', async () => {
  const sourcePack = { room_id: ROOM, state_key: '', shortcode: 'wave', via: ['example.org'] };
  const fixture = setup(
    [item('$root', '@ana:example.org'), item('$reply', '@kris:example.org')],
    '@kris:example.org',
    {},
    undefined,
    '$root'
  );
  await fixture.conversation.quickReact(ROOM, 'mxc://example.org/wave', sourcePack);
  expect(fixture.toggleReaction).toHaveBeenCalledWith({
    room_id: ROOM,
    event_id: '$reply',
    key: 'mxc://example.org/wave',
    source_pack: sourcePack,
    shortcode: null,
    thread_root: '$root',
    subscription: 7,
    persona: null,
  });
});

test('toggling an existing custom quick reaction omits its source pack', async () => {
  const key = 'mxc://example.org/wave';
  const sourcePack = { room_id: ROOM, state_key: '', shortcode: 'wave', via: ['example.org'] };
  const latest = {
    ...item('$latest', '@ana:example.org'),
    reactions: [{ key, senders: ['@kris:example.org'] }],
  };
  const fixture = setup([latest], '@kris:example.org');
  await fixture.conversation.quickReact(ROOM, key, sourcePack);
  expect(fixture.toggleReaction).toHaveBeenCalledWith({
    room_id: ROOM,
    event_id: '$latest',
    key: key,
    source_pack: null,
    shortcode: null,
    thread_root: null,
    subscription: 7,
    persona: null,
  });
});

test('removing your own reaction is skipped without permission to redact it', async () => {
  const mine = {
    ...item('$latest', '@ana:example.org'),
    reactions: [{ key: '😂', senders: ['@kris:example.org'] }],
  };
  const fixture = setup([mine], '@kris:example.org', {}, undefined, null, () => false);
  fixture.conversation.toggleReaction('$latest', '😂');
  await fixture.conversation.quickReact(ROOM, '😂');
  expect(fixture.toggleReaction).not.toHaveBeenCalled();
  fixture.conversation.toggleReaction('$latest', '🎉');
  expect(fixture.toggleReaction).toHaveBeenCalledOnce();
});

test('reaction failures reach the composer', async () => {
  const fixture = setup([item('$latest', '@ana:example.org')], '@kris:example.org');
  fixture.toggleReaction.mockRejectedValueOnce(new Error('offline'));
  await expect(fixture.conversation.quickReact(ROOM, '😂')).rejects.toThrow('offline');
});

test.each(['message', 'attachment'] as const)(
  'switches to live before sending a %s',
  async (kind) => {
    const live = Promise.withResolvers<undefined>();
    const beforeSend = vi.fn(() => live.promise);
    const { conversation, sendMessage, sendAttachment } = setup(
      [],
      '@kris:example.org',
      {},
      beforeSend
    );
    const sending =
      kind === 'message'
        ? conversation.sendMessage(ROOM, 'hello')
        : conversation.sendAttachment(ROOM, new File(['hello'], 'hello.txt'));
    expect(beforeSend).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(sendAttachment).not.toHaveBeenCalled();
    live.resolve(undefined);
    await sending;
    expect(kind === 'message' ? sendMessage : sendAttachment).toHaveBeenCalledTimes(1);
  }
);

test('a failed switch keeps the reply and prevents sending', async () => {
  const beforeSend = () => Promise.reject(new Error('live unavailable'));
  const { conversation, sendMessage } = setup(
    [item('$one', '@ana:example.org')],
    '@kris:example.org',
    {},
    beforeSend
  );
  conversation.reply('$one');
  await expect(conversation.sendMessage(ROOM, 'hello')).rejects.toThrow('live unavailable');
  expect(sendMessage).not.toHaveBeenCalled();
  expect(conversation.context?.eventId).toBe('$one');
});

test('a reply notifies the author it answers', async () => {
  const { conversation, sendMessage } = setup(
    [item('$one:example.org', '@ana:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$one:example.org');
  expect(conversation.context?.silentReply).toBe(false);

  await conversation.sendMessage(ROOM, 'sure');
  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'sure',
    expect.objectContaining({
      in_reply_to: '$one:example.org',
      silent_reply: false,
      mentions: ['@ana:example.org'],
    })
  );
});

test('a reply survives leaving the room and coming back', () => {
  const items = [item('$one:example.org', '@ana:example.org')];
  const first = setup(items, '@kris:example.org');
  first.conversation.reply('$one:example.org');

  const returned = setup(items, '@kris:example.org');
  expect(returned.conversation.context?.eventId).toBe('$one:example.org');

  returned.conversation.clearContext();
  expect(setup(items, '@kris:example.org').conversation.context).toBeNull();
});

test('a saved edit comes back ahead of a reply and ends with the edit', () => {
  const items = [item('$one:example.org', '@ana:example.org')];
  setup(items, '@kris:example.org').conversation.reply('$one:example.org');
  writeEdit(ROOM, {
    context: { kind: 'edit', eventId: '$mine:example.org', body: 'x' },
    doc: null,
  });

  const returned = setup(items, '@kris:example.org');
  expect(returned.conversation.context?.kind).toBe('edit');

  returned.conversation.clearContext();
  expect(setup(items, '@kris:example.org').conversation.context).toBeNull();
});

test('a thread keeps its own pending reply', () => {
  const items = [item('$one:example.org', '@ana:example.org')];
  setup(items, '@kris:example.org').conversation.reply('$one:example.org');

  expect(setup(items, '@kris:example.org', {}, undefined, '$root').conversation.context).toBeNull();
});

test('a sent reply is not restored', async () => {
  const items = [item('$one:example.org', '@ana:example.org')];
  const { conversation } = setup(items, '@kris:example.org');
  conversation.reply('$one:example.org');
  await conversation.sendMessage(ROOM, 'sure');

  expect(setup(items, '@kris:example.org').conversation.context).toBeNull();
});

test('/join opens the room preview instead of joining', async () => {
  const { conversation, sendMessage } = setup([], '@kris:example.org');

  await conversation.sendMessage(
    ROOM,
    '/join https://link.sable.moe/#/!abc:example.org?via=one.org'
  );

  expect(findOrJoinState.open).toBe(true);
  expect(parseJoinAddress(findOrJoinState.initial)).toEqual({
    address: '!abc:example.org',
    via: ['one.org'],
  });
  expect(sendMessage).not.toHaveBeenCalled();
});

test('muting the reply stops the mention', async () => {
  const { conversation, sendMessage } = setup(
    [item('$one:example.org', '@ana:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$one:example.org');
  conversation.toggleSilentReply();
  expect(conversation.context?.silentReply).toBe(true);

  await conversation.sendMessage(ROOM, 'sure');
  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'sure',
    expect.objectContaining({ silent_reply: true })
  );
});

test('replying to yourself never mentions', () => {
  const { conversation } = setup(
    [item('$one:example.org', '@kris:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$one:example.org');
  expect(conversation.context?.silentReply).toBe(true);
});

test.each([
  [false, null],
  [true, null],
  [false, '$root'],
  [true, '$root'],
] as const)(
  'media replies preserve silentReply=%s and threadRoot=%s',
  async (silentReply, threadRoot) => {
    vi.spyOn(runtime, 'runtimeConfig').mockResolvedValue(
      runtime.parseRuntimeConfig({ gifs: { proxyUrl: 'gifs.example' } })
    );
    const fixture = setup(
      [item('$one:example.org', '@ana:example.org')],
      '@kris:example.org',
      {},
      undefined,
      threadRoot
    );
    const { conversation } = fixture;
    const file = new File(['picture'], 'picture.png', { type: 'image/png' });
    const mentions = { user_ids: ['@bea:example.org'], room: false };
    const sentMentions = silentReply
      ? mentions
      : { ...mentions, user_ids: [...mentions.user_ids, '@ana:example.org'] };

    for (const kind of ['attachment', 'gallery', 'gif', 'location'] as const) {
      conversation.reply('$one:example.org');
      if (silentReply) conversation.toggleSilentReply();
      if (kind === 'attachment') {
        await conversation.sendAttachment(ROOM, file, { mentions });
        expect(fixture.sendAttachment).toHaveBeenLastCalledWith(
          ROOM,
          file,
          expect.objectContaining({
            inReplyTo: '$one:example.org',
            silentReply,
            mentions: sentMentions,
            threadRoot,
          })
        );
      } else if (kind === 'gallery') {
        await conversation.sendGallery(ROOM, [file, file], { mentions });
        expect(fixture.sendGallery).toHaveBeenLastCalledWith(
          ROOM,
          [file, file],
          expect.objectContaining({
            inReplyTo: '$one:example.org',
            silentReply,
            mentions: sentMentions,
            threadRoot,
          })
        );
      } else if (kind === 'gif') {
        await conversation.sendGif(ROOM, {
          id: 'cat',
          title: 'cat',
          mediaUrl: 'https://media.tenor.com/abc123/cat.gif',
          previewUrl: 'https://media.tenor.com/abc123/cat-tiny.gif',
          width: 320,
          height: 240,
          size: 1000,
          mimetype: 'image/gif',
        });
        expect(fixture.sendGif.mock.lastCall).toEqual([
          {
            room_id: ROOM,
            url: expect.any(String) as string,
            body: 'cat.gif',
            width: 320,
            height: 240,
            mimetype: 'image/gif',
            size: 1000,
            in_reply_to: '$one:example.org',
            silent_reply: silentReply,
            thread_root: threadRoot,
            persona: null,
          },
        ]);
      } else {
        await conversation.sendLocation(ROOM, 'here', 'geo:48,2');
        expect(fixture.sendLocation).toHaveBeenLastCalledWith({
          room_id: ROOM,
          body: 'here',
          geo_uri: 'geo:48,2',
          persona: null,
          in_reply_to: '$one:example.org',
          silent_reply: silentReply,
          thread_root: threadRoot,
        });
      }
      expect(conversation.context).toBeNull();
    }
  }
);

test('a picked GIF is uploaded instead of linked when reuploading is on', async () => {
  setPreference('reuploadGifs', true);
  vi.spyOn(runtime, 'runtimeConfig').mockResolvedValue(
    runtime.parseRuntimeConfig({
      gifs: { proxyUrl: 'gifs.example' },
      embeds: { serviceUrl: 'https://embeds.test' },
    })
  );
  const fetched = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(new Uint8Array([71, 73, 70])));
  const fixture = setup([], '@kris:example.org');
  const gif = {
    id: 'cat',
    title: 'cat',
    mediaUrl: 'https://media.tenor.com/abc123/cat.gif',
    previewUrl: 'https://media.tenor.com/abc123/cat-tiny.gif',
    width: 320,
    height: 240,
    size: 1000,
    mimetype: 'image/gif',
  };

  await fixture.conversation.sendGif(ROOM, gif);
  const [url, init] = fetched.mock.lastCall ?? [];
  expect(url).toBe(
    'https://embeds.test/_soliditas/gifs/media?url=https%3A%2F%2Fmedia.tenor.com%2Fabc123%2Fcat.gif'
  );
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  expect(fixture.sendGif).not.toHaveBeenCalled();
  const [, file] = fixture.sendAttachment.mock.lastCall as unknown as [string, File];
  expect([file.name, file.type, file.size]).toEqual(['cat.gif', 'image/gif', 3]);

  await fixture.conversation.sendGif(ROOM, { ...gif, mediaUrl: 'mxc://example.org/already' });
  expect(fixture.sendGif).toHaveBeenCalledTimes(1);

  await expect(
    fixture.conversation.sendGif(ROOM, { ...gif, mediaUrl: 'https://evil.example/cat.gif' })
  ).rejects.toThrow();
  expect(fetched).not.toHaveBeenCalledWith('https://evil.example/cat.gif', expect.anything());
});

test('a reply to a persona message names the persona', () => {
  const target = withRowFields({
    ...item('$one:example.org', '@ana:example.org'),
    per_message_profile: { display_name: 'Ghost' },
  } as unknown as TimelineItemView);
  const { conversation } = setup([target], '@kris:example.org');

  conversation.reply('$one:example.org');
  expect(conversation.context?.sender).toBe('Ghost');
});

test('a visible reaction aggregation can be replied to', () => {
  const reaction = withRowFields({
    ...item('$reaction:example.org', '@ana:example.org'),
    content: {
      kind: 'hidden_event',
      event_type: 'm.reaction',
      content: { 'm.relates_to': { event_id: '$message:example.org', key: '🎉' } },
      redacts: null,
    },
  });
  const { conversation, timeline } = setup([], '@kris:example.org');
  timeline.aggregations = [reaction];

  conversation.reply('$reaction:example.org');

  expect(conversation.context).toMatchObject({
    kind: 'reply',
    eventId: '$reaction:example.org',
    sender: 'Ana',
    body: 'Ana reacted with 🎉',
  });
});

test('a reply keeps the target formatting for its composer preview', () => {
  const target = item('$one:example.org', '@ana:example.org');
  target.content = {
    kind: 'message',
    body: ':rotate:',
    html: '<img data-mx-emoticon src="mxc://example.org/rotate" alt=":rotate:">',
    msgtype: 'text',
    edited: false,
    jumbo: null,
  };
  const { conversation } = setup([target], '@kris:example.org');

  conversation.reply('$one:example.org');

  expect(conversation.context).toMatchObject({
    body: ':rotate:',
    html: '<img data-mx-emoticon src="mxc://example.org/rotate" alt=":rotate:">',
  });
});

test('a reply context uses rendered preview text', () => {
  const target = item('$one:example.org', '@ana:example.org');
  target.content = {
    kind: 'message',
    body: '**bold** and ``code ` tick``',
    html: '<strong>bold</strong> and <code>code ` tick</code>',
    msgtype: 'text',
    edited: false,
    jumbo: null,
  };
  const { conversation } = setup([target], '@kris:example.org');
  conversation.reply('$one:example.org');
  expect(conversation.context).toMatchObject({
    body: 'bold and code ` tick',
    html: '<strong>bold</strong> and <code>code ` tick</code>',
  });
});

test('a reply to an earlier version targets the edit and quotes its text', async () => {
  const { conversation, sendMessage } = setup(
    [item('$one:example.org', '@ana:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$edit:example.org', {
    of: '$one:example.org',
    body: 'Helo',
    html: '<em>Helo</em>',
  });
  expect(conversation.context).toMatchObject({
    kind: 'reply',
    eventId: '$edit:example.org',
    sender: 'Ana',
    body: 'Helo',
    html: '<em>Helo</em>',
    silentReply: false,
  });

  await conversation.sendMessage(ROOM, 'typo');
  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'typo',
    expect.objectContaining({ in_reply_to: '$edit:example.org' })
  );
});

test('editing a pending message uses its transaction ID', async () => {
  const pending = {
    ...item('local-id', '@kris:example.org'),
    event_id: null,
    transaction_id: 'transaction-1',
  };
  const { conversation, editMessage } = setup([pending], '@kris:example.org');
  conversation.editLast();
  await conversation.sendMessage(ROOM, 'corrected');
  expect(editMessage).toHaveBeenCalledWith(
    ROOM,
    null,
    'corrected',
    expect.objectContaining({ transaction_id: 'transaction-1' })
  );
});

test('an edit started while sending targets the event once it is sent', async () => {
  const pending = {
    ...item('local-id', '@kris:example.org'),
    event_id: null,
    transaction_id: 'transaction-1',
  };
  const fixture = setup([pending], '@kris:example.org');
  fixture.conversation.edit('transaction-1', 'typo');
  fixture.timeline.items = [{ ...pending, event_id: '$sent', transaction_id: null }];
  await fixture.conversation.sendMessage(ROOM, 'corrected');
  expect(fixture.editMessage).toHaveBeenCalledWith(
    ROOM,
    '$sent',
    'corrected',
    expect.objectContaining({ transaction_id: null })
  );
});

test('editing a file caption replaces the caption and keeps the attachment', async () => {
  const file = withRowFields({
    ...item('$file', '@kris:example.org'),
    content: {
      kind: 'file',
      filename: 'main.rs',
      caption: 'the code',
      html: null,
      source: 'mxc://example.org/code',
      mime: 'text/plain',
      size: 128,
    },
  } as unknown as TimelineItemView);
  const { conversation, editMessage } = setup([file], '@kris:example.org');

  conversation.editLast();
  expect(conversation.context).toMatchObject({
    kind: 'edit',
    eventId: '$file',
    body: 'the code',
    mediaCaption: true,
  });

  await conversation.sendMessage(ROOM, 'the new code');
  expect(editMessage).toHaveBeenCalledWith(
    ROOM,
    '$file',
    'the new code',
    expect.objectContaining({ media_caption: true })
  );
});

function ownMessage(eventId: string, body: string): TimelineItemView {
  return withRowFields({
    ...item(eventId, '@kris:example.org'),
    content: { kind: 'message', body, html: `<p>${body}</p>` },
  } as unknown as TimelineItemView);
}

test('s/old/new edits your last message when sed edits are on', async () => {
  setPreference('sedEdits', true);
  const { conversation, editMessage, sendMessage } = setup(
    [
      ownMessage('$first', 'one fish'),
      item('$theirs', '@ana:example.org'),
      ownMessage('$last', 'two fish'),
    ],
    '@kris:example.org'
  );

  await conversation.sendMessage(ROOM, 's/fish/cat');

  expect(editMessage).toHaveBeenCalledWith(ROOM, '$last', 'two cat', expect.any(Object));
  expect(sendMessage).not.toHaveBeenCalled();
});

test('s/old/new is sent as written when sed edits are off', async () => {
  const { conversation, editMessage, sendMessage } = setup(
    [ownMessage('$last', 'two fish')],
    '@kris:example.org'
  );

  await conversation.sendMessage(ROOM, 's/fish/cat');

  expect(editMessage).not.toHaveBeenCalled();
  expect(sendMessage).toHaveBeenCalledWith(ROOM, 's/fish/cat', expect.any(Object));
});

test('s/old/new reports a last message that does not contain the text', async () => {
  setPreference('sedEdits', true);
  const { conversation, editMessage, sendMessage } = setup(
    [ownMessage('$last', 'two fish')],
    '@kris:example.org'
  );

  await expect(conversation.sendMessage(ROOM, 's/dog/cat')).rejects.toBeInstanceOf(SlashError);

  expect(editMessage).not.toHaveBeenCalled();
  expect(sendMessage).not.toHaveBeenCalled();
});

test('an edit shows in the timeline only when inline editing is on and the target is text', () => {
  const caption = withRowFields({
    ...item('$photo', '@kris:example.org'),
    content: { kind: 'image', caption: 'sunset', html: 'sunset' },
  } as unknown as TimelineItemView);
  const { conversation } = setup([ownMessage('$text', 'hello'), caption], '@kris:example.org');

  conversation.edit('$text', 'hello', null);
  expect(conversation.inlineEdit).toBe(false);

  setPreference('inlineEditing', true);
  expect(conversation.inlineEdit).toBe(true);

  conversation.edit('$photo', 'sunset', null, true);
  expect(conversation.inlineEdit).toBe(false);

  conversation.clearContext();
  expect(conversation.inlineEdit).toBe(false);
});

test('an inline draft comes back once, for the message it was typed in', () => {
  const { conversation } = setup([ownMessage('$text', 'hello')], '@kris:example.org');
  const doc = composerSchema.node('doc', null, [composerSchema.node('paragraph')]);

  conversation.stashInlineDraft('$text', doc);

  expect(conversation.takeInlineDraft('$other')).toBeUndefined();
  conversation.stashInlineDraft('$text', doc);
  expect(conversation.takeInlineDraft('$text')).toBe(doc);
  expect(conversation.takeInlineDraft('$text')).toBeUndefined();
});

test('keeps an edited message kind and persona when returning to live drops its row', async () => {
  const original = withRowFields({
    ...item('$original', '@kris:example.org'),
    content: {
      kind: 'message',
      body: 'before',
      html: 'before',
      msgtype: 'emote',
      edited: false,
      jumbo: null,
    },
    per_message_profile: { display_name: 'Ghost', avatar_url: null },
  } as TimelineItemView);
  const fixture = setup([original], '@kris:example.org', {}, () => {
    fixture.timeline.items = [];
    return Promise.resolve();
  });
  fixture.conversation.edit('$original', 'before');
  await fixture.conversation.sendMessage(ROOM, 'after');
  expect(fixture.editMessage).toHaveBeenCalledWith(
    ROOM,
    '$original',
    'after',
    expect.objectContaining({ kind: 'emote', persona: original.per_message_profile })
  );
});

test('editing a message shown from outside the timeline keeps its title, kind and persona', async () => {
  const post = withRowFields({
    ...item('$post', '@kris:example.org'),
    content: {
      kind: 'message',
      body: 'waves',
      html: 'waves',
      msgtype: 'emote',
      edited: false,
      jumbo: null,
    },
    forum_title: 'Release notes',
    per_message_profile: { display_name: 'Ghost', avatar_url: null },
  } as TimelineItemView);
  const { conversation, editMessage } = setup(
    [],
    '@kris:example.org',
    {},
    undefined,
    null,
    undefined,
    (eventId) => (eventId === '$post' ? post : undefined)
  );

  conversation.edit('$post', 'waves');
  expect(conversation.forumTitle).toBe('Release notes');
  await conversation.sendMessage(ROOM, 'waves back');

  expect(editMessage).toHaveBeenCalledWith(
    ROOM,
    '$post',
    'waves back',
    expect.objectContaining({
      kind: 'emote',
      persona: post.per_message_profile,
      forum_title: 'Release notes',
    })
  );
});

test('an edit still targets its event after the item leaves the visible timeline', async () => {
  const { conversation, editMessage } = setup([], '@kris:example.org');
  conversation.edit('$original', 'before');
  await conversation.sendMessage(ROOM, 'after');
  expect(editMessage).toHaveBeenCalledWith(ROOM, '$original', 'after', expect.anything());
});

test('an edit that changes nothing sends no event', async () => {
  const { conversation, editMessage } = setup(
    [item('$original', '@kris:example.org')],
    '@kris:example.org'
  );
  conversation.edit('$original', 'same');
  await conversation.sendMessage(ROOM, 'same');
  expect(editMessage).not.toHaveBeenCalled();
  expect(conversation.context).toBeNull();
});

test('an empty caption edit keeps the attachment', async () => {
  const { conversation, editMessage } = setup([], '@kris:example.org');
  conversation.edit('$image', 'caption', null, true);
  await conversation.sendMessage(ROOM, '');
  expect(editMessage).toHaveBeenCalledWith(
    ROOM,
    '$image',
    '',
    expect.objectContaining({ media_caption: true })
  );
});

function proxying() {
  setPreference('personaProxying', true);
  return setup([], '@kris:example.org', {
    personas: [
      {
        ...testPersona,
        id: 'kris',
        display_name: 'Kris',
        triggers: [{ prefix: 'k:', suffix: null, keep_trigger: false, alternate_avatar_id: null }],
      },
    ],
  });
}

test.each([
  ['k:hello', 'k:<em>hello</em>'],
  ['k: hello ', 'k: <em>hello</em> '],
])('attachment captions apply persona triggers in %j', async (caption, formattedCaption) => {
  const { conversation, sendAttachment } = proxying();
  const file = new File(['picture'], 'picture.png', { type: 'image/png' });
  await conversation.sendAttachment(ROOM, file, { caption, formattedCaption });
  expect(sendAttachment.mock.lastCall).toMatchObject([
    ROOM,
    file,
    {
      caption: 'hello',
      formattedCaption: '<em>hello</em>',
      persona: { id: 'kris' },
    },
  ]);
});

test('messages trim whitespace after removing persona triggers', async () => {
  const { conversation, sendMessage } = proxying();
  await conversation.sendMessage(ROOM, 'k: hello ', 'k: <em>hello</em> ');
  expect(sendMessage.mock.lastCall).toMatchObject([
    ROOM,
    'hello',
    {
      formatted: '<em>hello</em>',
      persona: { id: 'kris' },
    },
  ]);
});

test('messages containing only a persona trigger and whitespace are not sent', async () => {
  const { conversation, sendMessage } = proxying();
  await conversation.sendMessage(ROOM, 'k: \t\n ');
  expect(sendMessage).not.toHaveBeenCalled();
});

test('personas off in a room ignore the selection and proxy triggers', async () => {
  setPreference('personaProxying', true);
  const kris = {
    ...testPersona,
    id: 'kris',
    display_name: 'Kris',
    triggers: [{ prefix: 'k:', suffix: null, keep_trigger: false, alternate_avatar_id: null }],
  };
  const select = vi.fn(() => Promise.resolve());
  const { conversation, sendMessage } = setup([], '@kris:example.org', {
    personas: [kris],
    selectionFor: (roomId) =>
      roomId === null ? { persona_id: 'kris', valid_until: null, alternate_avatar_id: null } : null,
    disabledIn: (roomId) => roomId === ROOM,
    select,
  });

  await conversation.sendMessage(ROOM, 'k:!help');

  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'k:!help',
    expect.objectContaining({ persona: null })
  );
  expect(select).not.toHaveBeenCalled();
});

function rescheduling(
  scheduleMessage: () => Promise<unknown> = () => Promise.resolve('$new'),
  cancelScheduledMessage: () => Promise<unknown> = () => Promise.resolve()
) {
  const calls: string[] = [];
  const schedule = vi.fn(() => {
    calls.push('schedule');
    return scheduleMessage();
  });
  const cancel = vi.fn((_params: { delay_id: string }) => {
    calls.push('cancel');
    return cancelScheduledMessage();
  });
  const attach = vi.fn(() => Promise.resolve('attached'));
  const core = {
    session: { user_id: '@kris:example.org', device_id: 'DEV' },
    media: { scheduleAttachment: attach },
    rpc: { messages: { schedule: schedule, cancelScheduled: cancel } },
  } as unknown as CoreClient;
  const conversation = new Conversation({
    core,
    personas: {
      personas: [],
      ready: () => Promise.resolve(),
      selectionFor: () => null,
      associationFor: () => undefined,
    } as unknown as PersonaStore,
    timeline: { items: [] } as unknown as RoomTimeline,
    roomId: () => ROOM,
  });

  return { conversation, schedule, attach, cancel, calls };
}

test('saving an edited server-side schedule books the new one before cancelling the old', async () => {
  const { conversation, cancel, calls } = rescheduling();
  const dueTs = Date.now() + 60_000;
  conversation.editScheduled('old', 'typo', null, { dueTs });

  await conversation.schedule(ROOM, 'fixed', null, dueTs + 60_000);

  expect(calls).toEqual(['schedule', 'cancel']);
  expect(cancel).toHaveBeenCalledWith({ delay_id: 'old' });
  expect(conversation.context).toBeNull();
  expect(conversation.scheduledRevision).toBe(1);
});

const REPLY = { kind: 'reply', eventId: '$parent', body: 'question' } as const;

test('a scheduled attachment carries the reply, and its text follows without it', async () => {
  const { conversation, schedule, attach } = rescheduling();
  conversation.context = { ...REPLY };
  const file = new File(['image'], 'later.png', { type: 'image/png' });

  await conversation.schedule(ROOM, 'look', null, Date.now() + 60_000, [{ file }]);

  expect(attach).toHaveBeenCalledWith(
    ROOM,
    file,
    expect.any(Number),
    expect.objectContaining({ inReplyTo: '$parent' })
  );
  expect(schedule).toHaveBeenCalledWith(expect.objectContaining({ in_reply_to: null }));
  expect(conversation.context).toBeNull();
});

test('a failed schedule cancels its attachments and brings the reply back', async () => {
  const { conversation, cancel } = rescheduling(() => Promise.reject(new Error('offline')));
  conversation.context = { ...REPLY };
  const file = new File(['image'], 'later.png', { type: 'image/png' });

  await expect(
    conversation.schedule(ROOM, 'look', null, Date.now() + 60_000, [{ file }])
  ).rejects.toThrow('offline');

  expect(cancel).toHaveBeenCalledWith({ delay_id: 'attached' });
  expect(conversation.context).toMatchObject(REPLY);
});

test('an edited scheduled reply stays a reply', async () => {
  const { conversation, schedule } = rescheduling();
  const relation = { in_reply_to: '$parent', silent_reply: true, thread_root: null };
  conversation.editScheduled('old', 'typo', null, { dueTs: null, relation });

  await conversation.schedule(ROOM, 'fixed', null, Date.now() + 60_000);

  expect(schedule).toHaveBeenCalledWith(expect.objectContaining(relation));
});

test('a failed reschedule keeps the original and the edit', async () => {
  const { conversation, cancel } = rescheduling(() => Promise.reject(new Error('offline')));
  conversation.editScheduled('old', 'typo', null, { dueTs: null });

  await expect(conversation.schedule(ROOM, 'fixed', null, Date.now() + 60_000)).rejects.toThrow(
    'offline'
  );

  expect(cancel).not.toHaveBeenCalled();
  expect(conversation.context?.kind).toBe('schedule');
});

test('an original that cannot be cancelled is reported, not dropped silently', async () => {
  const { conversation, schedule } = rescheduling(undefined, () =>
    Promise.reject(new Error('gone'))
  );
  conversation.editScheduled('old', 'typo', null, { dueTs: null });

  await expect(
    conversation.schedule(ROOM, 'fixed', null, Date.now() + 60_000)
  ).rejects.toBeInstanceOf(ScheduledOriginalKept);

  expect(schedule).toHaveBeenCalledOnce();
  expect(conversation.context).toBeNull();
  expect(conversation.scheduledRevision).toBe(1);
});

test('a reply the SDK has not filled asks the core for its details once', async () => {
  const reply = withRowFields({
    ...item('$reply:example.org', '@kris:example.org'),
    in_reply_to: { event_id: '$reaction:example.org', sender: null, body: null, fallback: null },
  } as unknown as TimelineItemView);
  const filled = withRowFields({
    ...item('$filled:example.org', '@kris:example.org'),
    in_reply_to: {
      event_id: '$gone:example.org',
      sender: null,
      body: null,
      fallback: { kind: 'redacted' },
    },
  } as unknown as TimelineItemView);
  const fetchEventDetails = vi.fn(() => Promise.reject(new Error('unsupported')));
  const core = {
    session: { user_id: '@kris:example.org' },
    rpc: { timeline: { fetchEventDetails } },
  } as unknown as CoreClient;
  const timeline = { items: [reply, filled], subscriptionId: 7 } as unknown as RoomTimeline;
  const conversation = new Conversation({
    core,
    personas: {} as PersonaStore,
    timeline,
    roomId: () => ROOM,
  });

  conversation.fetchMissingReplyDetails();
  conversation.fetchMissingReplyDetails();
  await vi.waitFor(() => {
    expect(fetchEventDetails).toHaveBeenCalledOnce();
  });
  expect(fetchEventDetails).toHaveBeenCalledWith({
    room_id: ROOM,
    event_id: '$reply:example.org',
    thread_root: null,
    subscription: 7,
  });
});

test('editing steps back to the own message before the one being edited', () => {
  const me = '@kris:example.org';
  const { conversation } = setup(
    [
      item('$one:example.org', me),
      item('$two:example.org', '@ana:example.org'),
      item('$three:example.org', me),
    ],
    me
  );

  conversation.editLast();
  expect(conversation.context).toMatchObject({ kind: 'edit', eventId: '$three:example.org' });

  conversation.editLast('$three:example.org');
  expect(conversation.context).toMatchObject({ kind: 'edit', eventId: '$one:example.org' });

  conversation.editLast('$one:example.org');
  expect(conversation.context).toMatchObject({ kind: 'edit', eventId: '$one:example.org' });
});

test('editing the last own message includes an image caption', () => {
  const me = '@kris:example.org';
  const image = withRowFields({
    ...item('$image:example.org', me),
    content: {
      kind: 'image',
      filename: 'photo.png',
      caption: 'A photo',
      html: '<strong>A photo</strong>',
    },
  } as unknown as TimelineItemView);
  const { conversation } = setup([image], me);

  conversation.editLast();

  expect(conversation.context).toMatchObject({
    kind: 'edit',
    eventId: '$image:example.org',
    body: 'A photo',
    html: '<strong>A photo</strong>',
    mediaCaption: true,
  });
});

test('editing steps forward to the next own message and leaves after the last', () => {
  const me = '@kris:example.org';
  const { conversation } = setup(
    [
      item('$one:example.org', me),
      item('$two:example.org', '@ana:example.org'),
      item('$three:example.org', me),
    ],
    me
  );

  conversation.editLast('$three:example.org');
  conversation.editNext('$one:example.org');
  expect(conversation.context).toMatchObject({ kind: 'edit', eventId: '$three:example.org' });

  conversation.editNext('$three:example.org');
  expect(conversation.context).toBeNull();
});

const LINKS = '<p><a href="https://a.example/">a</a> <a href="https://b.example/">b</a></p>';

test('a link preview shown in the composer has its images prepared for the send', async () => {
  setPreference('encryptedUrlPreviews', true);
  const fixture = setup([], '@kris:example.org');
  const preview = previewWhitelistEntry('https://a.example/');
  fixture.urlPreview.mockResolvedValueOnce(preview);

  await fixture.conversation.loadLinkPreview('https://a.example/');

  expect(fixture.preparePreviewImages).toHaveBeenCalledWith({ room_id: ROOM, previews: [preview] });
});

test('a dismissed link is not previewed and the dismissal is spent by the send', async () => {
  setPreference('encryptedUrlPreviews', true);
  const fixture = setup([], '@kris:example.org');
  fixture.conversation.dismissPreview('https://a.example/');
  await fixture.conversation.sendMessage(ROOM, 'https://a.example/ https://b.example/', LINKS);

  expect(fixture.urlPreview).toHaveBeenCalledTimes(1);
  expect(fixture.urlPreview).toHaveBeenCalledWith({ url: 'https://b.example/', service: null });
  expect(fixture.sendMessage.mock.calls[0]?.[2]).toMatchObject({
    link_previews: [expect.objectContaining({ url: 'https://b.example/', title: null })],
    no_link_previews: false,
  });
  expect(fixture.conversation.dismissedPreviews).toEqual([]);
});

test.each([false, true])(
  'dismissing every link sends an opt-out with generation=%s',
  async (enabled) => {
    setPreference('encryptedUrlPreviews', enabled);
    const fixture = setup([], '@kris:example.org');
    fixture.conversation.dismissPreview('https://a.example/');
    fixture.conversation.dismissPreview('https://b.example/');
    await fixture.conversation.sendMessage(ROOM, 'https://a.example/ https://b.example/', LINKS);

    expect(fixture.urlPreview).not.toHaveBeenCalled();
    expect(fixture.sendMessage.mock.calls[0]?.[2]).toMatchObject({
      link_previews: [],
      no_link_previews: true,
    });
  }
);

test('does not fetch previews for URLs absent from the body', async () => {
  setPreference('encryptedUrlPreviews', true);
  const fixture = setup([], '@kris:example.org');
  await fixture.conversation.sendMessage(ROOM, 'a b', LINKS);
  expect(fixture.urlPreview).not.toHaveBeenCalled();
});

test.each([false, true])(
  'message types respect the selected PMP with room disabled=%s',
  async (disabled) => {
    const persona = testPersona;
    const h = setup([], '@kris:example.org', {
      personas: [persona],
      selectionFor: () => ({ persona_id: 'kris', valid_until: null, alternate_avatar_id: null }),
      disabledIn: () => disabled,
    });
    const profile: unknown = disabled
      ? null
      : expect.objectContaining({ id: 'kris', display_name: 'Kris' });
    await h.conversation.createPoll(ROOM, 'Lunch?', ['Soup', 'Pasta'], false);
    expect(h.createPoll).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
    h.conversation.votePoll('$poll', ['0']);
    expect(h.votePoll).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
    h.conversation.endPoll('$poll');
    expect(h.endPoll).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
    await h.conversation.sendLocation(ROOM, 'here', 'geo:48,2');
    expect(h.sendLocation).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
    await h.conversation.sendSticker(ROOM, 'mxc://example.org/sticker', 'wave');
    expect(h.sendSticker).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
    const image = new File(['image'], 'one.png', { type: 'image/png' });
    await h.conversation.sendGallery(ROOM, [image, image]);
    expect(h.sendGallery).toHaveBeenCalledWith(
      ROOM,
      [image, image],
      expect.objectContaining({ persona: profile })
    );
    await h.conversation.sendBotCommand(ROOM, '@bot:example.org', '!help', {
      command: 'help',
      arguments: {},
    });
    expect(h.sendMessage).toHaveBeenCalledWith(
      ROOM,
      '!help',
      expect.objectContaining({ persona: profile })
    );
    await h.conversation.sendMessage(ROOM, '/hug');
    expect(h.sendGesture).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
    await h.conversation.schedule(ROOM, 'later', null, Date.now() + 60_000);
    expect(h.schedule).toHaveBeenCalledWith(expect.objectContaining({ persona: profile }));
  }
);

test('a sent edit leaves the composer before the server answers', async () => {
  const fixture = setup([item('$mine', '@kris:example.org')], '@kris:example.org');
  const answered = Promise.withResolvers<undefined>();
  fixture.editMessage.mockReturnValueOnce(answered.promise);
  fixture.conversation.edit('$mine', 'typo');

  const sending = fixture.conversation.sendMessage(ROOM, 'fixed');
  expect(fixture.conversation.context).toBeNull();

  answered.resolve(undefined);
  await sending;
  expect(fixture.conversation.context).toBeNull();
});

test('a failed edit comes back to the composer', async () => {
  const fixture = setup([item('$mine', '@kris:example.org')], '@kris:example.org');
  fixture.editMessage.mockRejectedValueOnce(new Error('offline'));
  fixture.conversation.edit('$mine', 'typo');

  await expect(fixture.conversation.sendMessage(ROOM, 'fixed')).rejects.toThrow('offline');
  expect(fixture.conversation.context).toMatchObject({ kind: 'edit', eventId: '$mine' });
});

test('a reply started while the last one sends is kept', async () => {
  const items = [item('$one', '@ana:example.org'), item('$two', '@ana:example.org')];
  const fixture = setup(items, '@kris:example.org');
  const answered = Promise.withResolvers<undefined>();
  fixture.sendMessage.mockReturnValueOnce(answered.promise);
  fixture.conversation.reply('$one');

  const sending = fixture.conversation.sendMessage(ROOM, 'first');
  await vi.waitFor(() => {
    expect(fixture.sendMessage).toHaveBeenCalled();
  });
  expect(fixture.conversation.context).toBeNull();
  fixture.conversation.reply('$two');

  answered.resolve(undefined);
  await sending;
  expect(fixture.conversation.context?.eventId).toBe('$two');
});

test('an inline edit stays open until it is saved', async () => {
  setPreference('inlineEditing', true);
  const fixture = setup([item('$mine', '@kris:example.org')], '@kris:example.org');
  const answered = Promise.withResolvers<undefined>();
  fixture.editMessage.mockReturnValueOnce(answered.promise);
  fixture.conversation.edit('$mine', 'typo');

  const sending = fixture.conversation.sendMessage(ROOM, 'fixed');
  expect(fixture.conversation.context?.kind).toBe('edit');

  answered.resolve(undefined);
  await sending;
  expect(fixture.conversation.context).toBeNull();
});

test('a reply that fails after switching rooms comes back in its own room', async () => {
  let room = ROOM;
  const fixture = setup(
    [item('$one', '@ana:example.org')],
    '@kris:example.org',
    {},
    undefined,
    null,
    undefined,
    undefined,
    () => room
  );
  const answered = Promise.withResolvers<undefined>();
  fixture.sendMessage.mockReturnValueOnce(answered.promise);
  fixture.conversation.reply('$one');
  const sending = fixture.conversation.sendMessage(ROOM, 'first');
  await vi.waitFor(() => {
    expect(fixture.sendMessage).toHaveBeenCalled();
  });

  room = '!other:example.org';
  fixture.conversation.followRoom();
  answered.reject(new Error('offline'));
  await expect(sending).rejects.toThrow('offline');
  expect(fixture.conversation.context).toBeNull();

  room = ROOM;
  fixture.conversation.followRoom();
  expect(fixture.conversation.context).toMatchObject({ kind: 'reply', eventId: '$one' });
});

test('an edit that fails after switching rooms comes back in its own room', async () => {
  let room = ROOM;
  const fixture = setup(
    [item('$mine', '@kris:example.org')],
    '@kris:example.org',
    {},
    undefined,
    null,
    undefined,
    undefined,
    () => room
  );
  const answered = Promise.withResolvers<undefined>();
  fixture.editMessage.mockReturnValueOnce(answered.promise);
  fixture.conversation.edit('$mine', 'typo');
  const sending = fixture.conversation.sendMessage(ROOM, 'fixed');

  room = '!other:example.org';
  fixture.conversation.followRoom();
  answered.reject(new Error('offline'));
  await expect(sending).rejects.toThrow('offline');
  expect(fixture.conversation.context).toBeNull();

  room = ROOM;
  fixture.conversation.followRoom();
  expect(fixture.conversation.context).toMatchObject({ kind: 'edit', eventId: '$mine' });
});

test('a failed forum post edit comes back with its typed title', async () => {
  const fixture = setup([item('$mine', '@kris:example.org')], '@kris:example.org');
  const answered = Promise.withResolvers<undefined>();
  fixture.editMessage.mockReturnValueOnce(answered.promise);
  fixture.conversation.edit('$mine', 'typo');
  fixture.conversation.forumTitle = 'Better title';

  const sending = fixture.conversation.sendMessage(ROOM, 'fixed');
  expect(fixture.conversation.sendingEdit).toBe(true);
  expect(fixture.conversation.forumTitle).toBe('');

  answered.reject(new Error('offline'));
  await expect(sending).rejects.toThrow('offline');
  expect(fixture.conversation.sendingEdit).toBe(false);
  expect(fixture.conversation.forumTitle).toBe('Better title');
});
