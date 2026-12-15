import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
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

import { core } from '#lib/core/__mocks__/context.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import { item } from './timeline-item-fixtures';

test('an emote keeps its sender name upright so the clipped name is not cut', async () => {
  await render(TimelineItemHarness, { core, item: { item: item(true), collapsed: false } });

  const emote = document.querySelector<HTMLElement>('.emote');
  const name = emote?.querySelector<HTMLElement>('.sender');
  if (!emote || !name) throw new Error('the emote is not rendered');
  expect(getComputedStyle(emote).fontStyle).toBe('italic');
  expect(getComputedStyle(name).fontStyle).toBe('normal');
});
