import { afterEach, expect, it, vi } from 'vitest';

vi.mock('#lib/config/runtime-config.js', () => ({
  runtimeConfig: () => Promise.resolve({ embeds: { serviceUrl: 'https://embeds.test' } }),
}));

import { preferences } from '#lib/settings/preferences.svelte.js';
import type { LinkEmbedView, Rpc } from '#src/generated/protocol';

import { loadLinkEmbed } from './link-embed';

const EMBED: LinkEmbedView = { url: 'u', title: 'Video', author: null, thumbnail: null };

const linkEmbed = vi.fn<Rpc['messages']['linkEmbed']>();

afterEach(() => {
  linkEmbed.mockReset();
  preferences.useDearrow = false;
});

it('remembers an answer but asks again after a failure', async () => {
  linkEmbed.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(EMBED);
  await expect(loadLinkEmbed({ linkEmbed }, 'https://youtu.be/a', false)).resolves.toBeNull();
  await expect(loadLinkEmbed({ linkEmbed }, 'https://youtu.be/a', false)).resolves.toBe(EMBED);
  await expect(loadLinkEmbed({ linkEmbed }, 'https://youtu.be/a', false)).resolves.toBe(EMBED);
  expect(linkEmbed).toHaveBeenCalledTimes(2);
});

it('remembers that there is nothing to play', async () => {
  linkEmbed.mockResolvedValue(null);
  await loadLinkEmbed({ linkEmbed }, 'https://youtu.be/b', false);
  await loadLinkEmbed({ linkEmbed }, 'https://youtu.be/b', false);
  expect(linkEmbed).toHaveBeenCalledTimes(1);
});

it('asks again for the tunnel and for other DeArrow settings', async () => {
  linkEmbed.mockResolvedValue(EMBED);
  const url = 'https://youtu.be/c';
  await loadLinkEmbed({ linkEmbed }, url, false);
  await loadLinkEmbed({ linkEmbed }, url, true);
  preferences.useDearrow = true;
  await loadLinkEmbed({ linkEmbed }, url, true);
  const asked = { url, service: 'https://embeds.test' };
  expect(linkEmbed.mock.calls).toEqual([
    [{ ...asked, tunnel: false, dearrow: null }],
    [{ ...asked, tunnel: true, dearrow: null }],
    [{ ...asked, tunnel: true, dearrow: { fallback: 'youtube_autogen', frame: 'middle' } }],
  ]);
});
