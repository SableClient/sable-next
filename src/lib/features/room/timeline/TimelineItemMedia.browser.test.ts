import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { GalleryItemView, TimelineItemView } from '#src/generated/protocol';
import { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import { spoilerVisibility } from '#lib/ui/media/spoiler-visibility.svelte.js';

import {
  linkPreview,
  timelineImage,
  timelineItem,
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

const NARROW = 390;
const WIDE = 1280;
const MEDIA_MAX_PX = 400;
const MEDIA_MIN_PX = 128;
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
  setPreference('urlPreviews', false);
  setPreference('encryptedUrlPreviews', false);
  spoilerVisibility.clear();
  await page.viewport(414, 800);
});

function picture(width: number, height: number, mime = 'image/png'): TimelineItemView {
  const item = timelineImage('media-probe');
  if (item.content.kind !== 'image') throw new Error('expected an image');
  return { ...item, content: { ...item.content, source: SOURCE, mime, width, height } };
}

function video(width: number, height: number): TimelineItemView {
  return {
    ...timelineItem('media-probe', 'probe'),
    content: {
      kind: 'video',
      filename: 'clip.mp4',
      caption: null,
      html: null,
      edited: false,
      source: SOURCE,
      external_url: null,
      mime: 'video/mp4',
      width,
      height,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      playback: null,
    },
  };
}

function gallery(items: GalleryItemView[]): TimelineItemView {
  return {
    ...timelineItem('media-probe', 'probe'),
    content: { kind: 'gallery', body: '', html: '', items },
  };
}

const galleryImage = (filename: string, width: number, height: number): GalleryItemView => ({
  kind: 'image',
  filename,
  caption: null,
  source: SOURCE,
  mime: 'image/png',
  width,
  height,
  size: null,
  blurhash: null,
  thumbnail: null,
  spoiler: null,
  alt: null,
});

const galleryFile = (filename: string): GalleryItemView => ({
  kind: 'file',
  filename,
  caption: null,
  source: SOURCE,
  mime: 'text/css',
  size: 221,
});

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

async function mediaBox(selector: string) {
  await expect.poll(() => document.querySelector(`.timeline-viewport ${selector}`)).not.toBeNull();
  const node = document.querySelector(`.timeline-viewport ${selector}`);
  const row = node?.closest('.item');
  const viewport = document.querySelector('.timeline-viewport .viewport');
  if (!node || !row || !viewport) throw new Error('missing media row');
  const box = node.getBoundingClientRect();
  return {
    width: box.width,
    height: box.height,
    row: row.getBoundingClientRect().width,
    sideways: viewport.scrollWidth - viewport.clientWidth,
  };
}

async function loadedImage(): Promise<void> {
  await expect
    .poll(
      () =>
        document.querySelector<HTMLImageElement>('.timeline-viewport .media-image img')?.complete
    )
    .toBe(true);
}

test('a captionless picture fills its bubble on mobile rather than collapsing', async () => {
  await mountRow(picture(1000, 400), NARROW, 'bubble');
  await loadedImage();

  const box = await mediaBox('.media-image');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width).toBeLessThanOrEqual(box.row);
  expect(box.sideways).toBe(0);
});

test('a very tall picture keeps a usable width and a bounded height on mobile', async () => {
  await mountRow(picture(200, 6000), NARROW);
  await loadedImage();

  const box = await mediaBox('.media-image');
  expect(box.width).toBeCloseTo(MEDIA_MIN_PX, 0);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
  expect(box.sideways).toBe(0);
});

test('a very tall GIF is scaled to fit rather than cropped on mobile', async () => {
  Object.assign(core, { fetchMedia: vi.fn(() => new Promise(() => {})) });
  const gif = picture(200, 2000, 'image/gif');
  if (gif.content.kind !== 'image') throw new Error('expected an image');
  gif.content.source = JSON.stringify({ Plain: 'mxc://example.test/unloaded-tall-gif' });
  await mountRow(gif, NARROW);

  const box = await mediaBox('.media-image');
  expect(box.width / box.height).toBeCloseTo(200 / 2000, 2);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
});

test('an ordinary portrait keeps its shape on mobile', async () => {
  await mountRow(picture(600, 900), NARROW);
  await loadedImage();

  const box = await mediaBox('.media-image');
  expect(box.width / box.height).toBeCloseTo(600 / 900, 2);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
  expect(box.sideways).toBe(0);
});

test('a gallery in a bubble sets two pictures side by side within its row on mobile', async () => {
  await mountRow(
    gallery([galleryImage('one', 800, 600), galleryImage('two', 1000, 400)]),
    NARROW,
    'bubble'
  );

  const box = await mediaBox('.gallery');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width).toBeLessThanOrEqual(box.row);
  expect(box.sideways).toBe(0);

  const cells = [...document.querySelectorAll('.timeline-viewport .gallery .cell')].map((node) =>
    node.getBoundingClientRect()
  );
  expect(cells).toHaveLength(2);
  expect(cells[1]?.top).toBeCloseTo(cells[0]?.top ?? 0, 0);
  expect(cells[1]?.left ?? 0).toBeGreaterThanOrEqual(cells[0]?.right ?? Infinity);
});

test('a gallery keeps two columns on desktop', async () => {
  await mountRow(gallery([galleryImage('one', 800, 600), galleryImage('two', 800, 600)]), WIDE);

  await mediaBox('.gallery');
  const tops = [...document.querySelectorAll('.timeline-viewport .gallery .cell')].map(
    (node) => node.getBoundingClientRect().top
  );
  expect(tops).toHaveLength(2);
  expect(tops[1]).toBeCloseTo(tops[0] ?? 0, 0);
});

test('a gallery of files gives each file its own row on desktop', async () => {
  await mountRow(
    gallery([galleryFile('no-rounded-edges.sable.css'), galleryFile('hack-nerd.sable.css')]),
    WIDE
  );

  await mediaBox('.gallery');
  const boxes = [...document.querySelectorAll('.timeline-viewport .gallery .cell')].map((node) =>
    node.getBoundingClientRect()
  );
  expect(boxes).toHaveLength(2);
  expect(boxes[1]?.left).toBeCloseTo(boxes[0]?.left ?? 0, 0);
  expect(boxes[1]?.top ?? 0).toBeGreaterThanOrEqual(boxes[0]?.bottom ?? Infinity);
});

test('a video in a bubble fills its bubble on mobile', async () => {
  await mountRow(video(1920, 1080), NARROW, 'bubble');

  const box = await mediaBox('.media-frame');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width).toBeLessThanOrEqual(box.row);
  expect(box.sideways).toBe(0);
});

test('a picture is capped and its bubble hugs it once the column is wider than the cap', async () => {
  await mountRow(picture(1600, 900), WIDE, 'bubble');
  await loadedImage();

  const box = await mediaBox('.media-image');
  const bubble = await mediaBox('.content-bubble');
  expect(box.width).toBeCloseTo(MEDIA_MAX_PX, 0);
  expect(bubble.width).toBeLessThan(box.row);
  expect(box.sideways).toBe(0);
});

test('a portrait video is bounded like a portrait picture on mobile', async () => {
  await mountRow(video(600, 900), NARROW);

  const box = await mediaBox('.media-frame');
  expect(box.width / box.height).toBeCloseTo(600 / 900, 2);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
  expect(box.sideways).toBe(0);
});

test('a video with read receipts keeps its box on mobile', async () => {
  await mountRow({ ...video(600, 900), read_by: ['@bob:example.test'] }, NARROW);
  await expect
    .poll(() => document.querySelectorAll('.timeline-viewport .receipt-tail').length)
    .toBe(1);

  const box = await mediaBox('.media-frame');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width / box.height).toBeCloseTo(600 / 900, 2);
  expect(box.sideways).toBe(0);
});

// `estimateRowSize` reserves one box for both kinds.
test('a video takes the same box as the picture it shares dimensions with', async () => {
  await mountRow(picture(600, 900), WIDE);
  await loadedImage();
  const asPicture = await mediaBox('.media-image');
  document.body.replaceChildren();

  await mountRow(video(600, 900), WIDE);
  const asVideo = await mediaBox('.media-frame');

  expect(asVideo.width).toBeCloseTo(asPicture.width, 0);
  expect(asVideo.height).toBeCloseTo(asPicture.height, 0);
  expect(asVideo.sideways).toBe(0);
});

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

test.each([
  [400, 400, true],
  [300, 600, true],
  [1200, 630, false],
] as const)(
  'a %ix%i article preview image is a thumbnail (%s)',
  async (imageWidth, imageHeight, thumbnail) => {
    setPreference('urlPreviews', true);
    setPreference('encryptedUrlPreviews', true);
    await mountRow(
      {
        ...timelineItem('media-probe', 'https://example.test/article'),
        bundled_link_previews: [
          linkPreview('https://example.test/article', {
            title: 'Article title',
            description: 'Article description',
            site_name: 'Example',
            image: 'mxc://example.test/preview',
            image_mime: 'image/png',
            image_width: imageWidth,
            image_height: imageHeight,
          }),
        ],
      },
      WIDE
    );

    await expect.poll(() => document.querySelector('.link-preview-image')).not.toBeNull();
    const box = (document.querySelector('.link-preview-image') as Element).getBoundingClientRect();
    if (thumbnail) {
      expect(box.width).toBeLessThanOrEqual(80);
      expect(box.height).toBeLessThanOrEqual(80);
    } else {
      expect(box.width).toBeGreaterThan(200);
    }
    await expect.element(page.getByRole('link', { name: /Article title/ })).toBeVisible();
  }
);

function embed(description: string): TimelineItemView {
  return {
    ...timelineItem('media-probe', 'see https://example.test/page'),
    bundled_link_previews: [
      linkPreview('https://example.test/page', {
        title: 'Example page',
        description,
        site_name: 'Example',
      }),
    ],
  };
}

function rowHeight(): number {
  const message = document.querySelector(
    '.timeline-viewport [data-item-id="media-probe"] .message'
  );
  if (!message) throw new Error('no message');
  return Math.round(message.getBoundingClientRect().height);
}

async function settledHeight(): Promise<number> {
  let previous = Number.NaN;
  let steady = 0;
  while (steady < 5) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const current = rowHeight();
    steady = current === previous ? steady + 1 : 0;
    previous = current;
  }
  return previous;
}

test('receipts beside text, reactions, an embed or an image add no row of their own', async () => {
  setPreference('urlPreviews', true);
  setPreference('encryptedUrlPreviews', true);
  const text = timelineItem('media-probe', 'see https://example.test/page');
  const trailing: Record<string, [TimelineItemView, string]> = {
    text: [text, '.formatted-body'],
    reactions: [
      { ...text, reactions: [{ key: '👍', senders: ['@bob:example.test'] }] },
      '.reaction',
    ],
    embed: [embed('A description of the page'), '.link-preview'],
    image: [picture(800, 600), '.media-image img'],
  };

  for (const [name, [view, ready]] of Object.entries(trailing)) {
    const measure = async (readBy: string[]) => {
      const screen = await mountRow({ ...view, read_by: readBy }, WIDE);
      await expect.poll(() => document.querySelector(`.timeline-viewport ${ready}`)).not.toBeNull();
      if (name === 'image') await loadedImage();
      const height = await settledHeight();
      await screen.unmount();
      return height;
    };
    const plain = await measure([]);
    const receipted = await measure(['@bob:example.test']);
    expect(Math.abs(receipted - plain), name).toBeLessThanOrEqual(1);
  }
});

test('a receipt under a picture or an embed that fills the column never covers it', async () => {
  setPreference('urlPreviews', true);
  setPreference('encryptedUrlPreviews', true);
  const blocks = {
    '.media-image': picture(800, 600),
    '.link-preview': embed('A description of the page long enough to fill the whole card width'),
  };

  for (const [selector, view] of Object.entries(blocks)) {
    for (const width of [320, 350, WIDE]) {
      const screen = await mountRow(
        { ...view, read_by: ['@bob:example.test', '@carol:example.test'] },
        width
      );
      await expect
        .poll(() => document.querySelector(`.timeline-viewport ${selector}`))
        .not.toBeNull();
      if (selector === '.media-image') await loadedImage();
      await settledHeight();
      const block = document
        .querySelector(`.timeline-viewport ${selector}`)
        ?.getBoundingClientRect();
      const badge = document
        .querySelector('.timeline-viewport .read-receipt-stack')
        ?.getBoundingClientRect();
      if (!block || !badge) throw new Error('missing block or badge');
      const overlap =
        block.left < badge.right - 0.5 &&
        block.right > badge.left + 0.5 &&
        block.top < badge.bottom - 0.5 &&
        block.bottom > badge.top + 0.5;
      expect(overlap, `${selector} at ${String(width)}px`).toBe(false);
      await screen.unmount();
    }
  }
});
