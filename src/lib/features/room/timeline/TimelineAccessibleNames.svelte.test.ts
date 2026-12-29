// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
}));

vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({ personas: [], load: () => Promise.resolve() }),
}));

vi.mock('#lib/rooms/presence.svelte.js', async () => {
  const actual = await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  );
  return { ...actual, usePresenceStore: () => ({ get: () => null, peek: () => null }) };
});

import { formatMessageTimestamp } from '#lib/ui/date-time.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import { core, fileItem, hover, item, resetTimelineItemTest } from './timeline-item-fixtures';
import { withRowFields } from './row-fixtures.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { replyItem } from './timeline-item-fixtures';

afterEach(resetTimelineItemTest);

const TOOLBAR = /Add reaction|Reply|More actions/;

async function renderHovered(
  view: TimelineItemView,
  props: Record<string, unknown> = {}
): Promise<HTMLElement> {
  render(TimelineItemHarness, {
    props: { core, item: { item: view, collapsed: false, onReply: vi.fn(), ...props } },
  });
  await tick();
  const article = screen.getByRole('article');
  await hover(article);
  await tick();
  expect(document.querySelector('.message-actions')).not.toBeNull();
  return article;
}

test.each(
  (['modern', 'bubble', 'compact'] as const).flatMap((layout) =>
    [false, true].map((collapsed) => ({ layout, collapsed }))
  )
)(
  'a $layout message (collapsed: $collapsed) is named by sender, text and time',
  async ({ layout, collapsed }) => {
    const article = await renderHovered(item(false), { layout, collapsed });

    expect(article).toHaveAccessibleName(`Alice waves ${formatMessageTimestamp(0)}`);
    expect(article).not.toHaveAccessibleDescription();
  }
);

test('your own bubble, which shows no sender, still names it', async () => {
  const article = await renderHovered(
    { ...item(false), is_own: true },
    { layout: 'bubble', alignOwn: true }
  );

  expect(article).toHaveAccessibleName(/^Alice waves /);
});

test.each<[string, TimelineItemView, RegExp]>([
  ['an emote', item(true), /^Alice .*waves/],
  ['a file', fileItem(), /^Alice .*main\.rs/],
  [
    'a deleted message',
    withRowFields({
      ...item(false),
      content: {
        kind: 'redacted',
        reason: null,
        redacted_by: null,
        redaction_id: null,
        pruned: false,
      },
    }),
    /^Alice .*deleted/i,
  ],
  [
    'an undecryptable message',
    withRowFields({
      ...item(false),
      content: { kind: 'unable_to_decrypt', reason: 'unknown', session_id: null },
    }),
    /^Alice Waiting for this message /,
  ],
])('%s is named by its sender and content', async (_kind, view, name) => {
  const article = await renderHovered(view);

  expect(article).toHaveAccessibleName(name);
  expect(article).not.toHaveAccessibleName(TOOLBAR);
});

test.each([
  ['modern', 'connected'],
  ['modern', 'compact'],
  ['bubble', 'expanded'],
  ['compact', 'connected'],
] as const)('a %s reply with a %s preview names who it answers', async (layout, style) => {
  setPreference('replyPreviewStyle', style);
  const article = await renderHovered(replyItem(), { layout, collapsed: true });

  expect(article).toHaveAccessibleName(`Alice Replying to Bob waves ${formatMessageTimestamp(0)}`);
});

test('a room event is named by its text', async () => {
  const article = await renderHovered(
    withRowFields({
      ...item(false),
      content: {
        kind: 'membership',
        user_id: '@alice:example.org',
        change: 'joined',
        display_name: 'Alice',
        reason: null,
      },
    })
  );

  expect(article).toHaveAccessibleName(/^Alice joined/);
  expect(article).not.toHaveAccessibleName(TOOLBAR);
});

test('the seen-by group names every reader', async () => {
  const readers = ['Bob', 'Carol', 'Dave'].map((name) => ({
    user_id: `@${name.toLowerCase()}:example.org`,
    display_name: name,
    real_name: name,
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  }));
  const article = await renderHovered(
    { ...item(false), read_by: readers.map((reader) => reader.user_id) },
    { members: readers }
  );

  expect(screen.getByRole('group', { name: 'Seen by Bob, Carol, and Dave' })).toBeInTheDocument();
  expect(article).toHaveAccessibleName(/^Alice waves Seen by Bob, Carol, and Dave /);
});
