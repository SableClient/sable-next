import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { UrlPreviewView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/config/runtime-config.js', () => ({
  runtimeConfig: () =>
    Promise.resolve({ embeds: { serviceUrl: null }, gifs: { klipyApiKey: null } }),
}));

import PostLinkPreview from './PostLinkPreview.svelte';

test.each([
  { kind: 'video', frame: '.media-frame' },
  { kind: 'gif', frame: '.media-frame' },
  { kind: 'image', frame: '.post-media-image' },
] as const)('a post with a single $kind shows it with a real size', async ({ kind, frame }) => {
  const preview: UrlPreviewView = {
    url: 'https://x.com/alice/status/1',
    title: 'Alice (@alice)',
    description: 'clip',
    site_name: 'X',
    image: null,
    image_mime: null,
    image_width: null,
    image_height: null,
    video: null,
    theme_color: null,
    card: null,
    author_name: null,
    post: {
      url: null,
      author: { name: 'Alice', handle: 'alice', avatar: null, url: null },
      text: 'clip',
      translated_from: null,
      created_at: null,
      media: [
        {
          kind,
          source: 'mxc://example.org/clip',
          poster: 'mxc://example.org/still',
          mime: 'video/mp4',
          width: 1920,
          height: 1080,
          alt: null,
        },
      ],
      stats: null,
      sensitivity: null,
      sensitivity_reason: null,
      quote: null,
    },
  };
  await page.viewport(800, 800);
  const screen = await render(PostLinkPreview, {
    url: preview.url,
    preview,
    mediaHidden: false,
    tunnel: false,
  });

  const box = screen.container.querySelector(frame)?.getBoundingClientRect();
  expect(box?.width).toBeGreaterThan(100);
  expect(box?.height).toBeGreaterThan(50);
});
