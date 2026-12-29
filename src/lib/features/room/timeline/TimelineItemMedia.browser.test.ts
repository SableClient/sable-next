import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { TimelineItemView } from '#src/generated/protocol';
import { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import { spoilerVisibility } from '#lib/ui/media/spoiler-visibility.svelte.js';

import { timelineImage } from '../../../../../tests/e2e/fixtures/timeline-items';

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

const NARROW = 390;
const WIDE = 1280;
const SOURCE = JSON.stringify({ Plain: 'mxc://example.test/history-image' });

let bytes: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
  const canvas = new OffscreenCanvas(80, 60);
  canvas.getContext('2d')?.fillRect(0, 0, 80, 60);
  bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
});

beforeEach(() => {
  Object.assign(core, { fetchMedia: vi.fn(() => Promise.resolve(bytes)) });
});

afterEach(async () => {
  setPreference('layout', 'modern');
  spoilerVisibility.clear();
  await page.viewport(414, 800);
});

function picture(width: number, height: number, mime = 'image/png'): TimelineItemView {
  const item = timelineImage('media-probe');
  if (item.content.kind !== 'image') throw new Error('expected an image');
  return { ...item, content: { ...item.content, source: SOURCE, mime, width, height } };
}

async function mountRow(
  view: TimelineItemView,
  width: number,
  layout = 'modern',
  onOpenMedia?: (eventId: string) => void
) {
  await page.viewport(width, 900);
  setPreference('layout', layout as typeof preferences.layout);
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.hasSnapshot = true;
  timeline.items = [view];
  const screen = await render(TimelineListHarness, {
    list: {
      timeline,
      currentUserId: '@e2e:example.test',
      roomId: '!room:example.test',
      onRequestHistory: () => Promise.resolve(true),
      onRequestFuture: () => Promise.resolve(true),
      onRead: () => Promise.resolve(),
      callbacks: { onOpenMedia },
    },
  });
  await expect
    .poll(
      () => document.querySelector(`[data-item-id="${view.id}"]`)?.getBoundingClientRect().height
    )
    .toBeGreaterThan(0);
  return screen;
}

function spoilerPicture(): TimelineItemView {
  const item = picture(800, 600);
  if (item.content.kind !== 'image') throw new Error('expected an image');
  return { ...item, content: { ...item.content, spoiler: 'Final scene' } };
}

for (const [name, width] of [
  ['desktop', WIDE],
  ['mobile', NARROW],
] as const) {
  test(`image spoilers blur and reveal without opening the viewer on ${name}`, async () => {
    const onOpenMedia = vi.fn();
    await mountRow(spoilerPicture(), width, 'modern', onOpenMedia);
    const media = () => {
      const node = document.querySelector<HTMLElement>('.timeline-viewport .spoilerable-media');
      if (!node) throw new Error('missing spoilerable media');
      return node;
    };
    await expect.poll(() => media().querySelector('img')).not.toBeNull();
    await expect
      .poll(() => getComputedStyle(media().querySelector('.media-image-visual') as Element).filter)
      .toBe('blur(44px)');
    const hiddenBox = media().getBoundingClientRect();

    await page.getByRole('button', { name: 'Reveal History image' }).click();
    expect(media()).not.toHaveClass('spoilered');
    expect(onOpenMedia).not.toHaveBeenCalled();
    expect(media().getBoundingClientRect()).toEqual(hiddenBox);

    await userEvent.hover(media());
    await page.getByRole('button', { name: 'Hide History image' }).click();
    expect(media()).toHaveClass('spoilered');
    await page.getByRole('button', { name: 'Reveal History image' }).click();
    await page.getByRole('button', { name: 'Open History image' }).click();
    expect(onOpenMedia).toHaveBeenCalledWith('$media-probe:example.test');
  });
}
