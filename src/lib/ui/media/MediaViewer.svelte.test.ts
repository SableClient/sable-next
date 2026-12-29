// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { MediaItem } from '#lib/ui/media/media-viewer-types.js';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/platform/system-bars.js', () => ({ setSystemBarsHidden: vi.fn() }));

import * as files from '#lib/platform/files.js';
import * as platformOs from '#lib/platform/os.js';

import MediaViewer from './MediaViewer.svelte';
import { spoilerVisibility } from './spoiler-visibility.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';
import { imageItem as timelineImage } from '#lib/features/room/timeline/timeline-item-fixtures.js';
import { mediaViewerState as viewer } from './media-viewer-state.svelte.js';

const imageItem: MediaItem = {
  kind: 'image',
  html: null,
  filename: 'photo.png',
  caption: null,
  source: 'mxc://example.org/image',
  external_url: null,
  mime: 'image/png',
  width: 1600,
  height: 900,
  size: null,
  blurhash: null,
  thumbnail: null,
  spoiler: null,
  alt: null,
  animated: null,
  eventId: '$image',
  sender: 'Alice',
};

const videoItem: MediaItem = {
  kind: 'video',
  html: null,
  filename: 'clip.mp4',
  caption: null,
  source: 'mxc://example.org/video',
  external_url: null,
  mime: 'video/mp4',
  width: 640,
  height: 360,
  blurhash: null,
  thumbnail: null,
  spoiler: null,
  playback: null,
  eventId: '$video',
  sender: 'Alice',
};

function stubRects(container: DOMRect, content: DOMRect): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.classList.contains('stage')) return container;
    if (this.tagName === 'IMG') return content;
    return new DOMRect();
  });
}

function rect(width: number, height: number): DOMRect {
  return new DOMRect(0, 0, width, height);
}

const originalViewerClose = viewer.close.bind(viewer);

afterEach(() => {
  spoilerVisibility.clear();
  core.fetchMedia.mockReset();
  vi.restoreAllMocks();
  viewer.close = originalViewerClose;
  viewer.close();
  vi.useRealTimers();
});

const user = userEvent.setup();

function stage(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.stage');
  if (!element) throw new Error('viewer stage missing');
  return element;
}

async function openImage(
  items: MediaItem[] = [imageItem],
  onClose = () => {}
): Promise<HTMLElement> {
  viewer.items = items;
  viewer.eventId = '$image';
  viewer.close = onClose;
  render(MediaViewer);
  return screen.findByRole('img');
}

async function swipe(from: number, to: number): Promise<void> {
  await user.pointer([
    { keys: '[TouchA>]', target: stage(), coords: { clientX: 100, clientY: from } },
    { pointerName: 'TouchA', target: stage(), coords: { clientX: 100, clientY: to } },
  ]);
}

async function openMobileImage(os: 'android' | 'ios') {
  vi.spyOn(platformOs, 'isNativeMobile').mockReturnValue(true);
  vi.spyOn(platformOs, 'isAndroid').mockReturnValue(os === 'android');
  vi.spyOn(files, 'supportsPhotoLibrary').mockResolvedValue(true);
  const photos = vi.spyOn(files, 'saveImageToPhotos').mockResolvedValue('saved');
  const download = vi.spyOn(files, 'saveUrl').mockResolvedValue('saved');
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  await openImage();
  return { photos, download };
}

test('iOS saves to Photos with one tap and labels the button accordingly', async () => {
  const { photos, download } = await openMobileImage('ios');
  await user.click(screen.getByRole('button', { name: 'viewer.saveToPhotos' }));
  expect(photos).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/^blob:/),
    'photo.png',
    'image/png'
  );
  expect(download).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('Android downloads an image with one tap', async () => {
  const { photos, download } = await openMobileImage('android');
  await user.click(screen.getByRole('button', { name: 'viewer.downloadImage' }));
  expect(download).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/^blob:/),
    'photo.png',
    true
  );
  expect(photos).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('a spoiler opened in the viewer loads blurred without exposing its caption', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  viewer.items = [
    {
      ...imageItem,
      caption: 'Secret ending',
      alt: 'The hero wins',
      source: 'mxc://example.org/spoiler',
      spoiler: 'Ending',
    },
  ];
  viewer.eventId = '$image';
  render(MediaViewer);
  await tick();
  await vi.waitFor(() => {
    expect(document.querySelector('.stage img.spoilered')).toBeInTheDocument();
  });
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/spoiler', 0, 0);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(screen.queryByText(/photo\.png/)).not.toBeInTheDocument();
  expect(screen.queryByText('Secret ending')).not.toBeInTheDocument();
  expect(screen.queryByText('The hero wins')).not.toBeInTheDocument();

  const reveal = screen.getByRole('button', { name: 'timeline.revealImage:photo.png' });
  expect(reveal).toHaveAccessibleDescription('Ending');
  await user.click(reveal);
  expect(await screen.findByRole('img')).toBeInTheDocument();
  expect(document.querySelector('.stage img')).not.toHaveClass('spoilered');
});

test('a hidden video still waits for reveal before fetching', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  viewer.items = [{ ...videoItem, spoiler: 'Ending' }];
  viewer.eventId = '$video';
  render(MediaViewer);
  await tick();
  expect(core.fetchMedia).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /Ending/ }));
  await vi.waitFor(() => {
    expect(document.querySelector('video')).toBeInTheDocument();
  });
});

test('jumps to the selected message from More', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onJump = vi.fn();
  viewer.openPanel([imageItem], '$image', onJump);
  render(MediaViewer);

  await user.click(screen.getByRole('button', { name: 'timeline.moreActions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'common.jumpToMessage' }));

  await vi.waitFor(() => {
    expect(onJump).toHaveBeenCalledExactlyOnceWith('$image');
  });
  expect(viewer.eventId).toBeNull();
});

test('right-clicking the image offers to copy it and confirms the copy', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(new Blob(['x'], { type: 'image/png' }))
  );
  const write = vi.spyOn(navigator.clipboard, 'write').mockResolvedValue();
  const info = vi.spyOn(toasts, 'info');
  const img = await openImage();

  await user.pointer({ keys: '[MouseRight]', target: img });
  await user.click(await screen.findByRole('menuitem', { name: 'viewer.copyImage' }));

  await vi.waitFor(() => {
    expect(info).toHaveBeenCalledWith('viewer.imageCopied');
  });
  expect(write).toHaveBeenCalledOnce();
});

test('escape in the image menu closes the menu, not the viewer', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onClose = vi.fn();
  const img = await openImage([imageItem], onClose);

  await user.pointer({ keys: '[MouseRight]', target: img });
  await screen.findByRole('menuitem', { name: 'viewer.copyImage' });
  await user.keyboard('{Escape}');

  expect(onClose).not.toHaveBeenCalled();
});

test('backdrop click closes the viewer', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onClose = vi.fn();
  const img = await openImage([imageItem], onClose);

  await user.click(img);
  await user.click(screen.getByText('Alice'));
  await user.pointer({ keys: '[MouseRight]', target: stage() });
  expect(onClose).not.toHaveBeenCalled();

  await user.click(stage());
  expect(onClose).toHaveBeenCalledOnce();
});

test('backdrop drag keeps the viewer open', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onClose = vi.fn();
  const img = await openImage([imageItem], onClose);

  await user.pointer([
    { keys: '[MouseLeft>]', target: stage(), coords: { clientX: 50, clientY: 50 } },
    { target: stage(), coords: { clientX: 150, clientY: 50 } },
    { target: stage(), coords: { clientX: 50, clientY: 50 } },
    { keys: '[/MouseLeft]', target: stage() },
  ]);
  await user.pointer([
    { keys: '[MouseLeft>]', target: img },
    { keys: '[/MouseLeft]', target: stage() },
  ]);

  expect(onClose).not.toHaveBeenCalled();
});

test('arrow keys pan when zoomed and navigate otherwise', async () => {
  stubRects(rect(800, 600), rect(1600, 1200));
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const img = await openImage([imageItem, videoItem]);

  await user.click(screen.getByRole('button', { name: 'viewer.zoomIn' }));
  await user.keyboard('{ArrowRight}');

  expect(img.style.transform).toContain('translate(-40px, 0px)');
  expect(screen.getByText('Alice')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'timeline.moreActions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'viewer.reset' }));
  await user.keyboard('{ArrowRight}');

  await vi.waitFor(() => {
    expect(document.querySelector('video')).toBeInTheDocument();
  });
});

test('a timeline update keeps the image navigated to', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  await openImage([imageItem, videoItem]);

  await user.keyboard('{ArrowRight}');
  viewer.items = [imageItem, videoItem];
  await tick();

  expect(document.querySelector('video')).toBeInTheDocument();
});

test('keys typed in the zoom field stay in the field', async () => {
  stubRects(rect(800, 600), rect(1600, 1200));
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onClose = vi.fn();
  await openImage([imageItem, videoItem], onClose);

  await user.click(screen.getByRole('button', { name: '100%' }));
  await user.click(screen.getByRole('textbox', { name: 'viewer.setZoom' }));
  await user.keyboard('{ArrowRight}-{Escape}');

  expect(screen.getByRole('img')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '100%' })).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

test('double click zooms in, and again returns to the fitted size', async () => {
  stubRects(rect(800, 600), rect(1600, 1200));
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const clock = vi.spyOn(Date, 'now');
  clock.mockReturnValue(1_000);
  const img = await openImage();

  const tap = () =>
    user.pointer({ keys: '[MouseLeft]', target: img, coords: { clientX: 400, clientY: 300 } });

  await tap();
  clock.mockReturnValue(1_100);
  await tap();

  expect(img.style.transform).toContain('scale(2)');

  clock.mockReturnValue(2_000);
  await tap();
  clock.mockReturnValue(2_100);
  await tap();

  expect(img.style.transform).toContain('scale(1)');
});

test('a downward swipe past the threshold dismisses the viewer', async () => {
  stubRects(rect(800, 600), rect(1600, 1200));
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onClose = vi.fn();
  const img = await openImage([imageItem], onClose);

  await swipe(100, 220);

  expect(img.style.transform).toContain('translate(0px, 120px)');

  await user.pointer({ keys: '[/TouchA]', target: stage() });
  expect(onClose).toHaveBeenCalled();
});

test('a short swipe springs back instead of dismissing', async () => {
  stubRects(rect(800, 600), rect(1600, 1200));
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onClose = vi.fn();
  const img = await openImage([imageItem], onClose);

  await swipe(100, 130);
  await user.pointer({ keys: '[/TouchA]', target: stage() });

  expect(onClose).not.toHaveBeenCalled();
  expect(img.style.transform).toContain('translate(0px, 0px)');
});

test('closes when the displayed media is removed from the timeline', async () => {
  let entries = $state([timelineImage()]);
  viewer.open('$item', () => entries);
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MediaViewer);
  await screen.findByRole('dialog');
  entries = [];
  await vi.waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(viewer.eventId).toBeNull();
});
