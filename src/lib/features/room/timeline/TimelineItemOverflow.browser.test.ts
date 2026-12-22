import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { MessageKind, TimelineItemView } from '#src/generated/protocol';
import { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

import {
  linkPreview,
  timelineImage,
  timelineItem,
  withRowFields,
} from '../../../../../tests/e2e/fixtures/timeline-items';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  holdOverlayBack: () => {},
  afterOverlayPops: () => Promise.resolve(),
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({ rooms: [], roomSpaces: () => null }),
}));
vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({
    personas: [],
    load: () => Promise.resolve(),
    associationFor: () => undefined,
    selectionFor: () => null,
  }),
}));
vi.mock('../messages/event-items.svelte.js', () => ({
  useEventItems: () => ({ get: () => undefined }),
}));

import { core } from '#lib/core/__mocks__/context.js';

import TimelineListHarness from './TimelineListHarness.test.svelte';

const long = 'UnbrokenContent'.repeat(30);
const source = JSON.stringify({ Plain: 'mxc://example.test/history-image' });
const message = (html: string): TimelineItemView => ({
  ...timelineItem('general-19', long),
  content: {
    kind: 'message',
    body: long,
    html,
    msgtype: 'text',
    edited: false,
    jumbo: null,
  },
});
const alteredMessage = (flags: { msgtype?: MessageKind; edited?: boolean }) => {
  const item = message(`<p>${long}</p>`);
  if (item.content.kind === 'message') Object.assign(item.content, flags);
  return item;
};
const cases: Record<string, TimelineItemView> = {
  text: message(`<p>${long}</p>`),
  emote: alteredMessage({ msgtype: 'emote' }),
  notice: alteredMessage({ msgtype: 'notice' }),
  edited: alteredMessage({ edited: true }),
  url: message(`<a href="https://example.test/${long}">https://example.test/${long}</a>`),
  'inline code': message(`<p><code>${long}</code></p>`),
  'code block': message(`<pre><code class="language-rust">${long}</code></pre>`),
  'wrapped code block': message(`<pre><code>${long}</code></pre>`),
  table: message(`<table><tr>${`<td>${long}</td>`.repeat(20)}</tr></table>`),
  quote: message(`<blockquote><h1>${long}</h1><ul><li>${long}</li></ul></blockquote>`),
  'matrix mention': message(`<a href="https://matrix.to/#/@long:example.test">${long}</a>`),
  maths: message(`<div data-mx-maths="${'x+'.repeat(100)}x"></div>`),
  'inline maths': message(`<span data-mx-maths="\\mathrm{${long}}"></span>`),
  persona: {
    ...alteredMessage({ msgtype: 'emote' }),
    per_message_profile: {
      id: 'persona',
      display_name: long,
      avatar_url: null,
      pronouns: [{ summary: long, language: null }],
      color_on_light: null,
      color_on_dark: null,
      has_fallback: false,
      biography: null,
      banner_url: null,
      is_animal: null,
      has_animal: null,
      animal_need: null,
    },
  },
  'link preview': {
    ...message('<a href="https://example.test/preview">Preview</a>'),
    bundled_link_previews: [
      linkPreview('https://example.test/preview', {
        title: long,
        description: long,
        site_name: long,
      }),
    ],
  },
  reactions: {
    ...message('Reactions'),
    reactions: [{ key: long, senders: ['@alice:example.test'] }],
  },
  reply: {
    ...message('Reply'),
    in_reply_to: {
      event_id: '$general-1:example.test',
      sender: '@alice:example.test',
      sender_name: long,
      sender_mentioned: false,
      body: long,
      fallback: null,
      emotes: [],
    },
  },
  image: timelineImage('general-19'),
  video: {
    ...message(''),
    content: {
      kind: 'video',
      filename: long,
      caption: long,
      html: null,
      edited: false,
      source,
      external_url: null,
      mime: 'video/mp4',
      width: 6000,
      height: 100,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      playback: null,
    },
  },
  audio: {
    ...message(''),
    content: {
      kind: 'audio',
      filename: long,
      caption: long,
      html: null,
      edited: false,
      source: JSON.stringify({ Plain: 'mxc://example.test/overflow-audio' }),
      external_url: null,
      mime: 'audio/wav',
      duration_ms: 1000,
      waveform: [0.2, 0.8],
      voice: true,
      metadata: null,
    },
  },
  gallery: {
    ...message(''),
    content: {
      kind: 'gallery',
      body: long,
      html: `<p>${long}</p>`,
      items: [
        {
          kind: 'image',
          filename: long,
          caption: long,
          source,
          mime: 'image/png',
          width: 6000,
          height: 100,
          size: null,
          blurhash: null,
          thumbnail: null,
          spoiler: null,
          alt: null,
        },
      ],
    },
  },
  sticker: {
    ...message(''),
    content: { kind: 'sticker', body: long, source, mime: 'image/png', width: 6000, height: 100 },
  },
  file: {
    ...message(''),
    content: {
      kind: 'file',
      filename: long,
      caption: long,
      html: null,
      edited: false,
      source,
      external_url: null,
      mime: null,
      size: 123,
    },
  },
  poll: {
    ...message(''),
    content: {
      kind: 'poll',
      poll: {
        question: long,
        answers: [{ id: 'answer', text: long, votes: 0, selected: false, voters: [] }],
        max_selections: 1,
        undisclosed: false,
        ended_at: null,
        edited: false,
      },
    },
  },
  location: {
    ...message(''),
    content: {
      kind: 'location',
      body: long,
      geo_uri: 'geo:48.8,2.3',
      latitude: 48.8,
      longitude: 2.3,
    },
  },
  'live location': {
    ...message(''),
    content: {
      kind: 'live_location',
      body: long,
      latitude: 48.8,
      longitude: 2.3,
      live: false,
      expires_at: 0,
      updated_at: null,
    },
  },
  thread: {
    ...message('Thread'),
    thread_summary: {
      num_replies: 12,
      latest_event_id: '$reply:example.test',
      latest_timestamp: null,
      latest_sender: null,
      current_user_participated: null,
      latest_body: long,
      latest_fallback: null,
      latest_emotes: [],
    },
  },
  'moderation notice': {
    ...message(''),
    content: {
      kind: 'membership',
      user_id: '@departed:example.test',
      display_name: long,
      change: 'kicked_and_banned',
      reason: long,
    },
  },
  'room topic': {
    ...message(''),
    content: {
      kind: 'state_event',
      event_type: 'm.room.topic',
      state_key: '',
      content: null,
      prev_content: null,
      change: { kind: 'room_topic', topic: long },
    },
  },
  redaction: {
    ...message(''),
    content: {
      kind: 'redacted',
      reason: long,
      redacted_by: null,
      redaction_id: null,
      pruned: false,
    },
  },
  'raw state': {
    ...message(''),
    content: {
      kind: 'state_event',
      event_type: long,
      state_key: long,
      content: { [long]: long },
      prev_content: null,
      change: null,
    },
  },
  'profile change': {
    ...message(''),
    content: {
      kind: 'profile_change',
      user_id: '@oversized:example.test',
      display_name: { old: long, new: long + 'Changed' },
      avatar: null,
    },
  },
  malformed: { ...message(''), content: { kind: 'malformed', event_type: long } },
  unsupported: { ...message(''), content: { kind: 'unsupported', description: long } },
};

const scrollers: Record<string, string> = {
  'code block': 'pre',
  table: '.table-scroll',
  maths: '[data-mx-maths]',
  'inline maths': '[data-mx-maths]',
};

async function png(): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(600, 10);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas context');
  context.fillRect(0, 0, 600, 10);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

function variant(label: string, item: TimelineItemView, own: boolean): TimelineItemView {
  return {
    ...withRowFields(item),
    id: `overflow-${label.replaceAll(' ', '-')}-${String(own)}`,
    event_id: `$overflow-${label.replaceAll(' ', '-')}-${String(own)}:example.test`,
    sender: own ? '@e2e:example.test' : '@oversized:example.test',
    sender_name: long,
    is_own: own,
    read_by: ['@bob:example.test', '@alice:example.test'],
  };
}

const saved = {
  layout: preferences.layout,
  showHiddenEvents: preferences.showHiddenEvents,
  hideProfileChanges: preferences.hideProfileChanges,
};

beforeAll(async () => {
  const bytes = await png();
  Object.assign(core, {
    fetchMedia: vi.fn(() => Promise.resolve(bytes)),
  });
  setPreference('showHiddenEvents', true);
  setPreference('hideProfileChanges', false);
});

afterAll(async () => {
  setPreference('layout', saved.layout);
  setPreference('showHiddenEvents', saved.showHiddenEvents);
  setPreference('hideProfileChanges', saved.hideProfileChanges);
  document.documentElement.style.removeProperty('--font-scale');
  await page.viewport(414, 800);
});

for (const layout of ['modern', 'compact', 'bubble'] as const) {
  for (const { width, zoom } of [
    { width: 320, zoom: 1 },
    { width: 390, zoom: 1 },
    { width: 390, zoom: 1.5 },
    { width: 1280, zoom: 1 },
  ]) {
    describe(`a ${width}px ${layout} timeline at ${zoom} zoom`, () => {
      beforeEach(async () => {
        await page.viewport(width, 900);
        setPreference('layout', layout);
        document.documentElement.style.setProperty('--font-scale', String(zoom));
      });

      for (const [label, item] of Object.entries(cases)) {
        for (const own of [false, true]) {
          test(`keeps oversized ${label} within the timeline (${own ? 'sent' : 'received'})`, async () => {
            const view = variant(label, item, own);
            const { id, content } = view;
            const timeline = new RoomTimeline({} as CoreClient);
            timeline.hasSnapshot = true;
            timeline.items = [view];
            await render(TimelineListHarness, {
              list: {
                timeline,
                currentUserId: '@e2e:example.test',
                roomId: '!room:example.test',
                onRequestHistory: () => Promise.resolve(true),
                onRequestFuture: () => Promise.resolve(true),
                onRead: () => Promise.resolve(),
              },
            });

            await expect
              .poll(
                () =>
                  document.querySelector(`[data-item-id="${id}"]`)?.getBoundingClientRect()
                    .height ?? 0
              )
              .toBeGreaterThan(0);
            const node = document.querySelector<HTMLElement>(`[data-item-id="${id}"]`);
            if (!node) throw new Error(`no row ${id}`);
            const name = node.querySelector('header .sender-identity');
            const details = node.querySelector('header .message-details');
            if (
              layout !== 'compact' &&
              !own &&
              withRowFields(item).row === 'message' &&
              !(content.kind === 'message' && content.msgtype === 'emote')
            ) {
              expect(name, 'sender name').not.toBeNull();
              expect(details, 'message details').not.toBeNull();
            }
            if (name && details) {
              const a = name.getBoundingClientRect();
              const b = details.getBoundingClientRect();
              expect(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1).toBe(
                true
              );
            }
            if (label.includes('maths')) {
              await expect.poll(() => node.querySelector('.katex')).not.toBeNull();
            }
            if (label === 'audio') {
              await expect.poll(() => node.querySelector('.voice-message-player')).not.toBeNull();
            }
            if (label === 'image' || label === 'sticker' || label === 'gallery') {
              await expect
                .poll(() => node.querySelector('img')?.getBoundingClientRect().width ?? 0)
                .toBeGreaterThan(0);
            }
            const scroller = scrollers[label];
            if (scroller) {
              const element = node.querySelector<HTMLElement>(scroller);
              if (!element) throw new Error(`no ${scroller}`);
              expect(getComputedStyle(element).overflowX).toBe('auto');
              await expect.poll(() => element.scrollWidth - element.clientWidth).toBeGreaterThan(0);
            }
            if (label === 'wrapped code block') {
              const element = node.querySelector<HTMLElement>('pre');
              if (!element) throw new Error('no pre');
              expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth + 1);
            }
            if (label === 'table') {
              const cell = node.querySelector('td');
              if (!cell) throw new Error('no table cell');
              const range = document.createRange();
              range.selectNodeContents(cell);
              const lines = new Set(
                [...range.getClientRects()].map((rect) => Math.round(rect.top))
              );
              expect(lines.size).toBe(1);
            }
            const viewport = document.querySelector('.timeline-viewport .viewport');
            if (!viewport) throw new Error('no timeline viewport');
            await expect
              .poll(() => viewport.scrollWidth - viewport.clientWidth)
              .toBeLessThanOrEqual(1);
          });
        }
      }
    });
  }
}
