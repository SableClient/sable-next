// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');
vi.mock('#lib/config/runtime-config.js', () => ({
  runtimeConfig: () => Promise.resolve({ embeds: { serviceUrl: 'https://embeds.test' } }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import type { UrlPreviewView } from '#src/generated/protocol';

import { preferences } from '#lib/settings/preferences.svelte.js';

import YoutubeEmbed from './YoutubeEmbed.svelte';

declare const window: Window & { happyDOM: { settings: { disableIframePageLoading: boolean } } };
window.happyDOM.settings.disableIframePageLoading = true;

afterEach(() => {
  preferences.urlPreviews = false;
  core.rpc.messages.linkEmbed.mockReset();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let step = 0; step < 4; step += 1) {
    await Promise.resolve();
    await tick();
  }
}

test.each([
  [
    'https://sable.test',
    'aaaaaaaaaaa',
    'https://www.youtube-nocookie.com/embed/aaaaaaaaaaa?autoplay=1&start=42',
  ],
  [
    'tauri://localhost',
    'ddddddddddd',
    'https://embeds.test/_soliditas/embed/youtube?v=ddddddddddd&start=42',
  ],
  [
    'sable-app://app',
    'eeeeeeeeeee',
    'https://embeds.test/_soliditas/embed/youtube?v=eeeeeeeeeee&start=42',
  ],
])('shows the title and plays the video in place on %s', async (origin, id, src) => {
  vi.stubGlobal('location', new URL(origin));
  const thumbnail = `https://embeds.test/_soliditas/embed/youtube/thumbnail?v=${id}`;
  core.rpc.messages.linkEmbed.mockResolvedValue({
    url: `https://www.youtube.com/watch?v=${id}`,
    title: 'A video',
    author: 'A channel',
    thumbnail,
  });
  const user = userEvent.setup();
  const { container } = render(YoutubeEmbed, {
    url: `https://youtu.be/${id}?t=42`,
    encrypted: false,
    tunnel: false,
  });
  await settle();

  expect(screen.getByRole('link', { name: 'A channel A video' })).toHaveAttribute(
    'href',
    `https://youtu.be/${id}?t=42`
  );
  const play = screen.getByRole('button', { name: 'Play A video' });
  expect(play.querySelector('img')).toHaveAttribute('src', thumbnail);
  expect(container.querySelector('iframe')).not.toBeInTheDocument();

  await user.click(play);
  await settle();

  expect(container.querySelector('iframe')).toHaveAttribute('src', src);
});

test('a tunnelled thumbnail is loaded by the core, never by the page', async () => {
  core.media.fetchMedia.mockReset().mockImplementation(() => new Promise(() => {}));
  const thumbnail = 'https://i.ytimg.com/vi/fffffffffff/hq2.jpg';
  core.rpc.messages.linkEmbed.mockResolvedValue({
    url: 'https://www.youtube.com/watch?v=fffffffffff',
    title: 'A video',
    author: null,
    thumbnail,
  });
  const { container } = render(YoutubeEmbed, {
    url: 'https://youtu.be/fffffffffff',
    encrypted: true,
    tunnel: true,
  });
  await settle();

  expect(screen.getByRole('button', { name: 'Play A video' })).toBeInTheDocument();
  expect(container.querySelector('img')).not.toBeInTheDocument();
  await vi.waitFor(() => {
    expect(core.media.fetchMedia.mock.calls[0]).toContain(thumbnail);
  });
});

test('falls back to the homeserver preview for a video YouTube will not describe', async () => {
  preferences.urlPreviews = true;
  core.rpc.messages.linkEmbed.mockResolvedValue(null);
  const bundled: UrlPreviewView = {
    url: 'https://youtu.be/bbbbbbbbbbb',
    title: 'Unavailable video',
    description: null,
    site_name: 'YouTube',
    image: null,
    image_mime: null,
    image_width: null,
    image_height: null,
    video: null,
    theme_color: null,
    card: null,
    author_name: null,
    post: null,
  };
  render(YoutubeEmbed, { url: bundled.url, encrypted: false, bundled, tunnel: false });
  await settle();

  expect(screen.getByRole('link', { name: /Unavailable video/ }).parentElement).toHaveClass(
    'youtube-preview'
  );
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('shows no homeserver preview while YouTube has not answered', async () => {
  core.rpc.messages.linkEmbed.mockReturnValue(new Promise(() => {}));
  const bundled: UrlPreviewView = {
    url: 'https://youtu.be/ccccccccccc',
    title: 'Pending video',
    description: null,
    site_name: 'YouTube',
    image: null,
    image_mime: null,
    image_width: null,
    image_height: null,
    video: null,
    theme_color: null,
    card: null,
    author_name: null,
    post: null,
  };
  render(YoutubeEmbed, { url: bundled.url, encrypted: false, bundled, tunnel: false });
  await settle();

  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
