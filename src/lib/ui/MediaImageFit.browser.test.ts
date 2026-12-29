import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

import { core } from '#lib/core/__mocks__/context.js';

import MediaImage from './MediaImage.svelte';

afterEach(() => {
  core.fetchMedia.mockReset();
});

async function png(width: number, height: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')?.fillRect(0, 0, width, height);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

async function mountSealed(name: string, thumbnailWidth: number) {
  const source = JSON.stringify({ url: `mxc://example.org/${name}-original` });
  const thumbnail = JSON.stringify({ url: `mxc://example.org/${name}-thumbnail` });
  const small = await png(thumbnailWidth, (thumbnailWidth * 3) / 4);
  const large = await png(1600, 1200);
  core.fetchMedia.mockImplementation((requested: string) =>
    Promise.resolve(requested === thumbnail ? small : large)
  );
  const screen = await render(MediaImage, {
    source,
    thumbnail,
    alt: 'Photo',
    width: 800,
    height: 600,
    intrinsicWidth: 1600,
    intrinsicHeight: 1200,
    style: 'display:block;width:400px',
  });
  return { source, screen };
}

test('a sender thumbnail smaller than its box is replaced by the original', async () => {
  const { source, screen } = await mountSealed('undersized', 100);
  await expect.poll(() => screen.container.querySelector('img')?.naturalWidth).toBe(1600);
  expect(core.fetchMedia).toHaveBeenCalledWith(source, 0, 0);
});

test('a sender thumbnail that covers its box is kept', async () => {
  const { source, screen } = await mountSealed('covering', 1200);
  await expect.poll(() => screen.container.querySelector('img')?.naturalWidth).toBe(1200);
  for (let frame = 0; frame < 3; frame += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  expect(core.fetchMedia).not.toHaveBeenCalledWith(source, 0, 0);
});
