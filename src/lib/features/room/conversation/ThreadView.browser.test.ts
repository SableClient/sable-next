import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import type { TimelineItemView } from '#src/generated/protocol';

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

import { timelineItem } from '../timeline/test-items.js';
import ThreadViewHarness from './ThreadViewHarness.test.svelte';

afterEach(async () => {
  vi.restoreAllMocks();
  setPreference('formattingToolbar', false);
  await page.viewport(414, 896);
});

function reply(index: number): TimelineItemView {
  return {
    ...timelineItem(`reply-${String(index)}`, `Reply ${String(index)} to the release discussion`, {
      timestamp: index,
    }),
    thread_root: '$root',
  };
}

async function openThread(sidePanel: boolean) {
  vi.spyOn(RoomTimeline.prototype, 'startThread').mockImplementation(function (this: RoomTimeline) {
    this.mode = { kind: 'thread', rootEventId: '$root' };
    this.items = Array.from({ length: 30 }, (_, index) => reply(index));
    this.hasSnapshot = true;
    return Promise.resolve();
  });
  vi.spyOn(RoomTimeline.prototype, 'stop').mockResolvedValue();
  const screen = await render(ThreadViewHarness, {
    panel: { roomId: '!room:example.org', rootEventId: '$root', sidePanel, onClose: () => {} },
  });
  Object.assign(screen.container.style, { display: 'flex', height: '100vh' });
  return screen;
}

test('a long thread keeps its composer inside the viewport', async () => {
  await page.viewport(900, 800);
  const screen = await openThread(false);
  const panel = screen.getByRole('region', { name: 'Thread', exact: true });
  await expect.element(panel).toBeVisible();
  await expect.element(screen.getByText('Reply 29 to the release discussion')).toBeInTheDocument();

  const composer = panel.element().querySelector('.thread-composer');
  if (!composer) throw new Error('the panel has no composer');
  expect(panel.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(composer.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
});

test('the formatting toolbar keeps the thread composer inside the panel', async () => {
  await page.viewport(1400, 900);
  setPreference('formattingToolbar', true);
  const screen = await openThread(true);
  const panel = screen.getByRole('region', { name: 'Thread', exact: true });
  await expect
    .poll(() => panel.element().querySelector('.thread-composer .formatting'))
    .not.toBeNull();

  const node = panel.element();
  const composer = node.querySelector('.thread-composer');
  if (!composer) throw new Error('the panel has no composer');
  expect(
    composer.getBoundingClientRect().right - node.getBoundingClientRect().right
  ).toBeLessThanOrEqual(0.5);
  expect(node.scrollWidth - node.clientWidth).toBeLessThanOrEqual(0);
});
