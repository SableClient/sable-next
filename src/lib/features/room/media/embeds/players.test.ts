import { afterEach, expect, it, vi } from 'vitest';

const config = vi.hoisted<{ embeds: { serviceUrl: string | null } }>(() => ({
  embeds: { serviceUrl: 'https://embeds.test' },
}));

vi.mock('#lib/config/runtime-config.js', () => ({ runtimeConfig: () => Promise.resolve(config) }));

import { instagramPlayerUrl, youtubePlayerUrl } from './players';

const DIRECT = 'https://www.youtube-nocookie.com/embed/MTn_bhTVr2U?autoplay=1';
const SERVICE = 'https://embeds.test/_soliditas/embed/youtube?v=MTn_bhTVr2U';

afterEach(() => {
  config.embeds.serviceUrl = 'https://embeds.test';
  vi.unstubAllGlobals();
});

it.each([
  ['http:', 90, `${DIRECT}&start=90`],
  ['https:', null, DIRECT],
  ['tauri:', 90, `${SERVICE}&start=90`],
  ['sable-app:', null, SERVICE],
])('plays over %s from %s', async (protocol, start, expected) => {
  vi.stubGlobal('location', { protocol });
  await expect(youtubePlayerUrl('MTn_bhTVr2U', start)).resolves.toBe(expected);
});

it('plays directly without an embed service', async () => {
  vi.stubGlobal('location', { protocol: 'tauri:' });
  config.embeds.serviceUrl = null;
  await expect(youtubePlayerUrl('MTn_bhTVr2U', null)).resolves.toBe(DIRECT);
});

it('opens an Instagram post or reel on its own embed page', () => {
  expect(instagramPlayerUrl('CxYz_123-ab', false)).toBe(
    'https://www.instagram.com/p/CxYz_123-ab/embed/'
  );
  expect(instagramPlayerUrl('CxYz_123-ab', true)).toBe(
    'https://www.instagram.com/reel/CxYz_123-ab/embed/'
  );
});
