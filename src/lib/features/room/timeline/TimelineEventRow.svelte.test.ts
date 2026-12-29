// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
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

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import { core, hover, resetTimelineItemTest, item } from './timeline-item-fixtures';
import { withRowFields } from './row-fixtures.js';

afterEach(resetTimelineItemTest);

test('a membership row keeps its notice look and still carries the action layer', async () => {
  const joined: TimelineItemView = withRowFields({
    ...item(false),
    content: {
      kind: 'membership',
      user_id: '@alice:example.org',
      change: 'joined',
      display_name: 'Alice',
      reason: null,
    },
  });
  render(TimelineItemHarness, {
    props: { core, item: { item: joined, collapsed: false, onReply: vi.fn() } },
  });
  await tick();

  const row = document.querySelector('article.event-row');
  if (!row) throw new Error('the membership event was not wrapped in an actionable row');
  expect(row.querySelector('.state')).not.toBeNull();
  expect(row.querySelector('header .sender')).toBeNull();

  await hover(row);
  await tick();
  expect(document.querySelector('.message-actions')).not.toBeNull();
});
