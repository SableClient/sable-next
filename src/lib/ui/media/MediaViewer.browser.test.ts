import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  holdOverlayBack: () => {},
}));
vi.mock('#lib/platform/system-bars.js', () => ({ setSystemBarsHidden: vi.fn() }));

import { core } from '#lib/core/__mocks__/context.js';
import { imageItem } from '#lib/features/room/timeline/timeline-item-fixtures.js';
import MediaViewerHostHarness from './MediaViewerHostHarness.test.svelte';
import { mediaViewerState } from './media-viewer-state.svelte';

async function png(): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(800, 600);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas context');
  context.fillStyle = '#3366cc';
  context.fillRect(0, 0, 800, 600);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

beforeEach(() => {
  Object.assign(core, { fetchMedia: vi.fn(png), forgetMedia: vi.fn() });
  Object.defineProperty(navigator, 'share', { value: () => Promise.resolve(), configurable: true });
});

const originalMediaViewerStateClose = mediaViewerState.close.bind(mediaViewerState);

afterEach(async () => {
  vi.unstubAllGlobals();
  await page.viewport(414, 800);
  mediaViewerState.close = originalMediaViewerStateClose;
  mediaViewerState.close();
});

async function closeWithEscape(open: (opener: HTMLButtonElement) => Promise<void>) {
  await page.viewport(1280, 900);
  const screen = await render(MediaViewerHostHarness);
  const opener = document.createElement('button');
  opener.textContent = 'Open image';
  opener.addEventListener('click', () => {
    mediaViewerState.open('$item', () => [imageItem()]);
  });
  document.body.append(opener);
  await open(opener);
  await expect
    .element(screen.getByRole('dialog', { name: 'Media viewer', exact: true }))
    .toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => document.activeElement).toBe(opener);
  const visible = opener.matches(':focus-visible');
  opener.remove();
  return visible;
}

test('closing with Escape keeps the focus ring on an opener reached by keyboard', async () => {
  expect(
    await closeWithEscape(async (opener) => {
      opener.focus({ focusVisible: true });
      await userEvent.keyboard('{Enter}');
    })
  ).toBe(true);
});
