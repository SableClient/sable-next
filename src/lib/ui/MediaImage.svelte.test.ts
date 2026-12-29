import { readFileSync } from 'node:fs';

// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { type ComponentProps } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { flushed } from '#lib/ui/flushed.js';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';

import MediaImage from './MediaImage.svelte';
import MediaOutroHarness from './MediaOutroHarness.test.svelte';
import { cachedMediaUrl, loadMediaUrl } from './media-url.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { mockStillFrames, STILL } from '#lib/test-support/still-frame.js';

afterEach(() => {
  core.fetchMedia.mockReset();
  core.forgetMedia.mockClear();
  preferences.autoplayGifs = true;
  preferences.autoplayStickers = true;
  preferences.pauseAnimationsWhenInactive = false;
  preferences.pixelatedImages = 'never';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const user = userEvent.setup({ delay: null });
const retryButton = () => screen.getByRole('button', { name: /Retry/ });
const shownImage = () => document.querySelector('img.media-image-content');

async function breakShownImage(): Promise<void> {
  await vi.waitFor(() => {
    expect(shownImage()).not.toBeNull();
  });
  const broken = shownImage()?.getAttribute('src');
  void fireEvent.error(find('img.media-image-content'));
  await vi.waitFor(() => {
    expect(shownImage()?.getAttribute('src')).not.toBe(broken);
  });
}

test('refreshes the account image after a long background session', async () => {
  const now = vi.spyOn(Date, 'now');
  now.mockReturnValue(1_000);
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  render(MediaImage, {
    source: 'mxc://example.org/resumed-account',
    alt: 'Account',
    width: 96,
    height: 96,
    refreshOnResume: true,
  });
  await settle();
  const before = screen.getByAltText('Account').getAttribute('src');
  await fireEvent.load(screen.getByAltText('Account'));

  window.dispatchEvent(new Event('pagehide'));
  await settle();
  now.mockReturnValue(61_000);
  window.dispatchEvent(new Event('pageshow'));
  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(2);
  expect(screen.getByAltText('Account').getAttribute('src')).not.toBe(before);
  window.dispatchEvent(new Event('pageshow'));
  await settle();
  expect(core.fetchMedia).toHaveBeenCalledTimes(2);
});

test('recovers an undecodable account avatar when the app resumes', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  render(MediaImage, {
    source: 'mxc://example.org/invalidated-account',
    alt: 'Account',
    width: 96,
    height: 96,
    original: true,
    refreshOnResume: true,
  });
  await settle();
  for (let step = 0; step < 3; step += 1) {
    await fireEvent.error(screen.getByAltText('Account'));
    await settle();
  }
  expect(core.fetchMedia).toHaveBeenCalledTimes(3);

  window.dispatchEvent(new Event('pagehide'));
  await settle();
  now.mockReturnValue(61_000);
  window.dispatchEvent(new Event('pageshow'));
  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(4);
  expect(screen.getByAltText('Account')).toHaveAttribute('src', expect.stringMatching(/^blob:/));
});

function find(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`${selector} was not rendered`);
  return element;
}

test('does not retry a failed media request in a render loop', async () => {
  core.fetchMedia.mockRejectedValue(new Error('thumbnail failed'));
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/image',
      alt: 'Image',
      width: 800,
      height: 600,
    },
  });

  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(1);
});

test('a 2540-emote pack restores an evicted preview while other media is pending', async () => {
  const props = (index: number) => ({
    source: `mxc://example.org/large-pack-${String(index)}`,
    alt: `Large pack emote ${String(index)}`,
    width: 72,
    height: 72,
    thumbnailWidth: 144,
    thumbnailHeight: 144,
  });
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  for (let index = 0; index < 2540; index += 1) {
    await loadMediaUrl({ session: null, media: core }, props(index).source, 144, 144);
  }
  expect(core.fetchMedia).toHaveBeenCalledTimes(2540);
  expect(cachedMediaUrl({ session: null }, props(0).source, 144, 144)).toBeUndefined();

  const finish: (() => void)[] = [];
  core.fetchMedia.mockImplementation((source: string) =>
    source === props(0).source
      ? Promise.resolve(new Uint8Array([1]))
      : new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
          finish.push(() => {
            resolve(new Uint8Array([1]));
          });
        })
  );
  for (let index = 2540; index < 2546; index += 1) render(MediaImage, { props: props(index) });
  await settle();
  expect(finish).toHaveLength(6);

  try {
    render(MediaImage, { props: props(0) });
    await settle();
    expect(screen.getByAltText('Large pack emote 0')).toHaveAttribute(
      'src',
      expect.stringContaining('blob:')
    );
    expect(core.fetchMedia).toHaveBeenCalledTimes(2547);
  } finally {
    for (const resolve of finish) resolve();
    await settle();
  }
});

test('does not re-request media that the homeserver cannot provide', async () => {
  core.fetchMedia.mockRejectedValue(new Error('media unavailable'));
  const props = {
    source: 'mxc://example.org/unavailable-image',
    alt: 'Image',
    width: 800,
    height: 600,
  };
  const first = render(MediaImage, { props });

  await settle();
  first.unmount();

  render(MediaImage, { props });
  await flushed();

  expect(core.fetchMedia).toHaveBeenCalledTimes(1);
});

test('shows an unavailable state instead of a blank image', async () => {
  core.fetchMedia
    .mockRejectedValueOnce(new Error('media unavailable'))
    .mockResolvedValueOnce(new Uint8Array(new ArrayBuffer()));
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/unavailable-state',
      alt: 'Holiday photo',
      width: 800,
      height: 600,
      onclick: vi.fn(),
      retryable: true,
    },
  });

  await settle();

  expect(screen.getByText(/Holiday photo: Media unavailable/)).toBeInTheDocument();
  expect(retryButton()).toBeEnabled();
  await user.click(retryButton());
  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(2);
  expect(document.querySelector('.media-image-unavailable')).toBeNull();
});

test('a failed hidden image keeps its caption private and its retry accessible', async () => {
  core.fetchMedia.mockRejectedValue(new Error('media unavailable'));
  render(MediaImage, {
    source: 'mxc://example.org/hidden-unavailable',
    alt: 'Secret ending',
    width: 800,
    height: 600,
    spoilerReason: 'Ending',
    spoilerHidden: true,
    retryable: true,
  });
  await settle();

  expect(document.querySelector('.media-image-unavailable')).not.toBeNull();
  expect(screen.queryByText(/Secret ending/)).not.toBeInTheDocument();
  expect(retryButton()).toBeEnabled();
});

test('a remounted image does not ask again for a source still held', async () => {
  vi.useFakeTimers();
  core.fetchMedia.mockRejectedValue(new Error('media unavailable'));
  const props = {
    source: 'mxc://dead.example/remounted',
    alt: 'Avatar',
    width: 96,
    height: 96,
  };

  render(MediaImage, { props }).unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(core.fetchMedia).toHaveBeenCalledTimes(1);

  const remounted = render(MediaImage, { props });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(core.fetchMedia).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(1_000);
  expect(core.fetchMedia).toHaveBeenCalledTimes(2);

  const latecomer = render(MediaImage, { props });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(core.fetchMedia).toHaveBeenCalledTimes(2);

  latecomer.unmount();
  remounted.unmount();
  vi.useRealTimers();
});

test('shares a pending media request across component instances', async () => {
  const createObjectURL = vi.spyOn(URL, 'createObjectURL');
  let resolve!: (bytes: Uint8Array<ArrayBuffer>) => void;
  core.fetchMedia.mockReturnValue(
    new Promise((next) => {
      resolve = next;
    })
  );
  const props = {
    source: 'mxc://example.org/shared-image',
    alt: 'Image',
    width: 800,
    height: 600,
  };

  const first = render(MediaImage, { props });
  render(MediaImage, { props });
  await flushed();

  expect(core.fetchMedia).toHaveBeenCalledTimes(1);
  resolve(new Uint8Array(new ArrayBuffer()));
  await settle();
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  first.unmount();
});

const vectorOf = (bytes: number) =>
  new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'.padEnd(bytes));

test('an oversized SVG waits for a click before it is rendered', async () => {
  core.fetchMedia.mockResolvedValue(vectorOf(1024 * 1024 + 1));
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/oversized-vector',
      alt: 'Huge',
      width: 800,
      height: 600,
      mime: 'image/svg+xml',
      retryable: true,
    },
  });
  await settle();
  expect(shownImage()).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Load media' }));
  expect(shownImage()).not.toBeNull();
  expect(core.fetchMedia).toHaveBeenCalledOnce();
});

test('an oversized SVG avatar without a declared type reports a failure', async () => {
  const onfailed = vi.fn();
  const source = 'mxc://example.org/oversized-avatar';
  core.fetchMedia.mockResolvedValue(vectorOf(1024 * 1024 + 1));
  render(MediaImage, { props: { source, alt: '', width: 96, height: 96, onfailed } });
  await settle();

  expect(shownImage()).toBeNull();
  expect(onfailed).toHaveBeenCalledWith(source);
});

test('loads GIFs from the original so they animate', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/autoplayed',
      alt: 'Animated image',
      width: 800,
      height: 600,
      mime: 'image/gif',
    },
  });

  await flushed();
  await Promise.resolve();
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/autoplayed', 0, 0);
});

test('a GIF its sender flagged as still loads the thumbnail (MSC4230)', async () => {
  preferences.autoplayGifs = false;
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/still',
      alt: 'Still image',
      width: 800,
      height: 600,
      mime: 'image/gif',
      animatedHint: false,
    },
  });

  await flushed();
  await Promise.resolve();
  expect(core.fetchMedia).not.toHaveBeenCalledWith('mxc://example.org/still', 0, 0);
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/still', 800, 600);
  expect(document.querySelector('.gif-preview-source')).toBeNull();
});

test('a PNG its sender flagged as animated loads the original (MSC4230)', async () => {
  preferences.autoplayGifs = false;
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/apng',
      alt: 'Animated PNG',
      width: 800,
      height: 600,
      mime: 'image/png',
      animatedHint: true,
    },
  });

  await flushed();
  await Promise.resolve();
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/apng', 0, 0);
  await vi.waitFor(() => {
    expect(document.querySelector('.gif-preview-source')).not.toBeNull();
  });
});

test.each(['image/gif', 'image/webp', 'image/apng', 'image/avif'])(
  'shows a still %s preview until its play button is pressed',
  async (mime) => {
    preferences.autoplayGifs = false;
    core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:animated');
    render(MediaImage, {
      props: {
        source: 'mxc://example.org/animated',
        alt: 'Animated image',
        width: 800,
        height: 600,
        mime,
      },
    });

    const container = document.querySelector<HTMLElement>('.media-image');
    if (!container) throw new Error('media image was not rendered');
    await vi.waitFor(() => {
      expect(container.querySelector('.gif-preview-source')).not.toBeNull();
    });
    const preview = container.querySelector<HTMLImageElement>('.gif-preview-source');
    if (!preview) throw new Error('animation preview was not rendered');
    void fireEvent.load(preview);
    await flushed();

    expect(container.querySelector('canvas')).not.toBeNull();
    expect(container.querySelector('.play-gif')).not.toBeNull();
    expect(container.querySelector('img:not(.gif-preview-source)')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Play animation' }));
    // The one image plays: hidden behind the canvas until now, shown from here.
    const playing = document.querySelector<HTMLImageElement>('img');
    expect(playing?.src).toBe('blob:animated');
    expect(playing?.getAttribute('aria-hidden')).toBeNull();
    expect(document.querySelector('.play-gif')).toBeNull();
  }
);

test('stops a playing GIF instead of opening the viewer', async () => {
  preferences.autoplayGifs = false;
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const onclick = vi.fn();
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/stoppable',
      alt: 'Animated image',
      width: 800,
      height: 600,
      mime: 'image/gif',
      onclick,
    },
  });

  await vi.waitFor(() => {
    expect(document.querySelector('.gif-preview-source')).not.toBeNull();
  });
  void fireEvent.load(find('.gif-preview-source'));
  await flushed();
  await user.click(screen.getByRole('button', { name: 'Play animation' }));

  const playing = screen.getByRole('button', { name: 'Stop animation' });
  await user.click(playing);

  expect(onclick).not.toHaveBeenCalled();
  expect(document.querySelector('.play-gif')).not.toBeNull();
  // The wrapper never changes element, only what pressing it means.
  expect(playing).toHaveAccessibleName('Play animation');
});

async function settle(): Promise<void> {
  await flushed();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await flushed();
}

async function mountAndLoad(
  props: ComponentProps<typeof MediaImage>,
  served: { width: number; height: number } | null
): Promise<void> {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:served');
  if (served === null) {
    vi.stubGlobal('createImageBitmap', undefined);
  } else {
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ ...served, close: () => {} }));
  }
  render(MediaImage, { props });
  await settle();
}

test('keeps the event dimensions when the served file disagrees', async () => {
  // The served file is a thumbnail and need not share the original's shape, so
  // adopting it would resize the row on load and shift everything below.
  await mountAndLoad(
    {
      source: 'mxc://example.org/thumbnailed',
      alt: 'Image',
      width: 800,
      height: 600,
      intrinsicWidth: 600,
      intrinsicHeight: 900,
    },
    { width: 1000, height: 400 }
  );

  expect(document.querySelector('.media-image')?.getAttribute('style')).toContain(
    `--media-ratio: ${String(600 / 900)}`
  );
});

test.each([
  { intrinsicWidth: 1600, intrinsicHeight: 900, expected: 1600 / 900 },
  { intrinsicWidth: 1600, intrinsicHeight: null, expected: 800 / 600 },
  { intrinsicWidth: null, intrinsicHeight: 900, expected: 800 / 600 },
  { intrinsicWidth: 0, intrinsicHeight: 900, expected: 800 / 600 },
])('reserves a valid aspect ratio for $intrinsicWidth x $intrinsicHeight', async (size) => {
  core.fetchMedia.mockRejectedValue(new Error('not needed'));
  render(MediaImage, {
    props: {
      source: `mxc://example.org/ratio-${String(size.intrinsicWidth)}-${String(size.intrinsicHeight)}`,
      alt: 'Image',
      width: 800,
      height: 600,
      intrinsicWidth: size.intrinsicWidth,
      intrinsicHeight: size.intrinsicHeight,
    },
  });
  await flushed();

  expect(document.querySelector('.media-image')?.getAttribute('style')).toContain(
    `--media-ratio: ${String(size.expected)}`
  );
});

test('an undecodable thumbnail falls back to the original, then stops', async () => {
  vi.useFakeTimers();
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer(4)));
  const onfailed = vi.fn();
  const source = 'mxc://example.org/undecodable-thumbnail';
  const instance = render(MediaImage, {
    props: { source, alt: 'photo', width: 800, height: 600, onfailed },
  });
  const image = (): HTMLImageElement | null =>
    document.querySelector<HTMLImageElement>('img.media-image-content');

  for (let step = 0; step < 3; step += 1) {
    await vi.advanceTimersByTimeAsync(0);
    void fireEvent.error(image() ?? find('img.media-image-content'));
  }
  await vi.advanceTimersByTimeAsync(0);

  expect(core.fetchMedia).toHaveBeenLastCalledWith(source, 0, 0);
  expect(onfailed).not.toHaveBeenCalled();

  for (let step = 0; step < 3; step += 1) {
    void fireEvent.error(image() ?? find('img.media-image-content'));
    await vi.advanceTimersByTimeAsync(0);
  }
  await vi.advanceTimersByTimeAsync(120_000);

  expect(core.fetchMedia).toHaveBeenCalledTimes(6);
  expect(core.forgetMedia).toHaveBeenCalledTimes(2);
  expect(onfailed).toHaveBeenCalledOnce();
  expect(image()).toBeNull();
  expect(document.querySelector('.media-image-unavailable')).not.toBeNull();
  instance.unmount();
  vi.useRealTimers();
});

test('an effect re-run after an undecodable original does not bring the retries back', async () => {
  vi.useFakeTimers();
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer(4)));
  const props = $state({
    source: 'mxc://example.org/undecodable-rerun',
    alt: 'photo',
    width: 800,
    height: 600,
    mime: 'image/png',
  });
  const instance = render(MediaImage, { props });
  const image = (): HTMLImageElement | null =>
    document.querySelector<HTMLImageElement>('img.media-image-content');

  for (let step = 0; step < 6; step += 1) {
    await vi.advanceTimersByTimeAsync(0);
    void fireEvent.error(image() ?? find('img.media-image-content'));
  }
  props.mime = 'image/jpeg';
  await vi.advanceTimersByTimeAsync(120_000);

  expect(core.fetchMedia).toHaveBeenCalledTimes(6);
  expect(document.querySelector('.media-image-unavailable')).not.toBeNull();
  instance.unmount();
  vi.useRealTimers();
});

test('a manual retry of an undecodable image drops the stored copy first', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer(4)));
  const source = 'mxc://example.org/undecodable-retried';
  render(MediaImage, {
    props: { source, alt: 'photo', width: 800, height: 600, retryable: true },
  });
  for (let step = 0; step < 6; step += 1) await breakShownImage();
  core.forgetMedia.mockClear();
  await user.click(retryButton());

  await vi.waitFor(() => {
    expect(core.fetchMedia).toHaveBeenCalledTimes(7);
  });
  expect(core.forgetMedia).toHaveBeenCalledWith(source);
  expect(core.fetchMedia).toHaveBeenLastCalledWith(source, 800, 600);
});

test('falls back to the original when the thumbnail comes back sideways', async () => {
  await mountAndLoad(
    {
      source: 'mxc://example.org/sideways',
      alt: 'Image',
      width: 800,
      height: 600,
      intrinsicWidth: 3024,
      intrinsicHeight: 4032,
    },
    { width: 4032, height: 3024 }
  );

  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/sideways', 800, 600);
  expect(core.fetchMedia).toHaveBeenLastCalledWith('mxc://example.org/sideways', 0, 0);
});

test('retries a failed load on its own, without a retry button', async () => {
  vi.useFakeTimers();
  core.fetchMedia
    .mockRejectedValueOnce(new Error('media unavailable'))
    .mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  const instance = render(MediaImage, {
    props: {
      source: 'mxc://remote.example/cold-avatar',
      alt: '',
      width: 96,
      height: 96,
    },
  });

  await vi.advanceTimersByTimeAsync(0);
  expect(core.fetchMedia).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(2000);

  expect(core.fetchMedia).toHaveBeenCalledTimes(2);
  instance.unmount();
  vi.useRealTimers();
});

const ANIMATED_GIF = new Uint8Array(
  readFileSync('crates/sable-model/tests/fixtures/images/animated.gif')
);

async function mountLoadedEmote(
  source: string,
  extra: Partial<ComponentProps<typeof MediaImage>> = {},
  bytes: Uint8Array = ANIMATED_GIF
): Promise<{
  image: () => HTMLImageElement | null;
}> {
  core.fetchMedia.mockResolvedValue(bytes);
  mockStillFrames(() => `blob:${source}`);
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(32);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(32);
  render(MediaImage, {
    props: { source, alt: 'party', width: 32, height: 32, original: true, ...extra },
  });
  const image = () => document.querySelector<HTMLImageElement>('img.media-image-content');
  await vi.waitFor(() => {
    expect(image()).not.toBeNull();
  });
  const loaded = image();
  if (!loaded) throw new Error('emote was not rendered');
  void fireEvent.load(loaded);
  await flushed();
  return { image };
}

test('an encrypted picture loads the sender thumbnail instead of the original', async () => {
  const source = JSON.stringify({ url: 'mxc://example.org/sealed-original' });
  const thumbnail = JSON.stringify({ url: 'mxc://example.org/sealed-thumbnail' });
  render(MediaImage, {
    props: { source, thumbnail, alt: 'Photo', width: 800, height: 600 },
  });

  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(1);
  expect(core.fetchMedia).toHaveBeenCalledWith(thumbnail, 800, 600);
});

test('resizing an encrypted picture reuses its original file', async () => {
  const source = JSON.stringify({ url: 'mxc://example.org/encrypted-resize' });
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const image = render(MediaImage, {
    props: { source, alt: 'Photo', width: 800, height: 600 },
  });
  await settle();
  const url = document.querySelector('img')?.src;
  expect(url).toBeTruthy();

  await image.rerender({ source, alt: 'Photo', width: 400, height: 300 });
  await settle();
  expect(document.querySelector('img')?.src).toBe(url);
  expect(core.fetchMedia).toHaveBeenCalledOnce();

  await image.rerender({ source, alt: 'Photo', width: 400, height: 300, original: true });
  await settle();
  expect(document.querySelector('img')?.src).toBe(url);
  expect(core.fetchMedia).toHaveBeenCalledOnce();
});

test('a plain picture keeps the server thumbnail of the original', async () => {
  render(MediaImage, {
    props: {
      source: 'mxc://example.org/plain-original',
      thumbnail: 'mxc://example.org/plain-thumbnail',
      alt: 'Photo',
      width: 800,
      height: 600,
    },
  });

  await settle();

  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/plain-original', 800, 600);
});

test('a hidden animated image holds a still frame', async () => {
  const { image } = await mountLoadedEmote('mxc://example.org/hidden-gif', {
    spoilerHidden: true,
  });

  await vi.waitFor(() => {
    expect(image()?.getAttribute('src')).toBe(STILL);
  });
});

test.each([false, true])(
  'a request failing while an outro holds the media reads no stale state (avatar: %s)',
  async (avatar) => {
    let fail = () => {};
    core.fetchMedia.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = () => {
            reject(new Error('media unavailable'));
          };
        })
    );
    const warn = vi.spyOn(console, 'warn');
    const name = `outro-failure-${String(avatar)}`;
    const instance = render(MediaOutroHarness, { props: { name, shown: true, avatar } });
    await settle();

    await instance.rerender({ name, shown: false, avatar });
    fail();
    await settle();

    expect(warn.mock.calls.flat().join('\n')).not.toContain('derived_inert');
    instance.unmount();
  }
);

test('keeps the original of a small file and sizes thumbnails to a dense screen', async () => {
  vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2);
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const large = { width: 800, height: 600, intrinsicWidth: 4000, intrinsicHeight: 3000 };
  render(MediaImage, {
    ...large,
    source: 'mxc://example.org/dense-light',
    alt: 'Light',
    size: 500_000,
  });
  render(MediaImage, {
    ...large,
    source: 'mxc://example.org/dense-heavy',
    alt: 'Heavy',
    size: 5_000_000,
  });
  render(MediaImage, { ...large, source: 'mxc://example.org/dense-unsized', alt: 'Unsized' });
  await settle();
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/dense-light', 0, 0);
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/dense-heavy', 1600, 1200);
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/dense-unsized', 1600, 1200);
});

test('an image that finishes loading after its component is gone is ignored', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const warn = vi.spyOn(console, 'warn');
  const instance = render(MediaImage, {
    source: 'mxc://example.org/left-before-loading',
    alt: 'Left',
    width: 96,
    height: 96,
  });
  await settle();
  const image = screen.getByAltText('Left');
  instance.unmount();

  image.dispatchEvent(new Event('load'));
  image.dispatchEvent(new Event('error'));

  expect(warn.mock.calls.flat().join(' ')).not.toContain('derived_inert');
});

test('an image that stops loading after the app was suspended is rebuilt from the core', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const source = 'mxc://example.org/suspended';
  render(MediaImage, { props: { source, alt: 'photo', width: 96, height: 96 } });

  await breakShownImage();

  expect(core.fetchMedia).toHaveBeenCalledTimes(2);
  expect(core.fetchMedia).toHaveBeenLastCalledWith(source, 96, 96);
  expect(core.forgetMedia).not.toHaveBeenCalled();
});

test('a stored copy that still cannot be shown is dropped before asking the server', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const source = 'mxc://example.org/bad-stored-copy';
  render(MediaImage, { props: { source, alt: 'photo', width: 96, height: 96 } });

  await breakShownImage();
  await breakShownImage();

  expect(core.forgetMedia).toHaveBeenCalledWith(source);
  expect(core.fetchMedia).toHaveBeenCalledTimes(3);
  expect(core.fetchMedia).toHaveBeenLastCalledWith(source, 96, 96);
});

test('a source that displays again gets every recovery step after its next failure', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const source = 'mxc://example.org/recovered-twice';
  render(MediaImage, { props: { source, alt: 'photo', width: 96, height: 96 } });

  await breakShownImage();
  await breakShownImage();
  void fireEvent.load(find('img.media-image-content'));
  await flushed();
  core.forgetMedia.mockClear();
  await breakShownImage();
  await breakShownImage();

  expect(core.forgetMedia).toHaveBeenCalledOnce();
  expect(core.fetchMedia).toHaveBeenCalledTimes(5);
  expect(shownImage()).not.toBeNull();
});
