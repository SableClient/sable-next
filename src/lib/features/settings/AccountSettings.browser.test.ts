import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { ProfileView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  holdOverlayBack: () => {},
}));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';

import SettingsPanelHarness from './SettingsPanelHarness.test.svelte';

const profile: ProfileView = {
  user_id: '@me:example.org',
  display_name: 'Me',
  avatar_url: 'mxc://example.test/wide-avatar',
  real_name: 'Me',
  real_avatar_url: null,
  bio: null,
  hero_color: null,
  hero_brightness: null,
  banner_url: 'mxc://example.test/wide-banner',
  status: null,
  pronouns: [],
  timezone: null,
  name_color_light: null,
  name_color_dark: null,
  animal: null,
  extra: [],
  supporter_awards: null,
  legacy_fields: [],
};

async function widePng(): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(2400, 200);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas context');
  context.fillStyle = '#336699';
  context.fillRect(0, 0, 2400, 200);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

beforeEach(() => {
  Object.assign(core, {
    session: { user_id: '@me:example.org', account_id: 'a1', homeserver: 'example.org' },
    encryption: null,
    userProfile: vi.fn(() => Promise.resolve(profile)),
    profile: vi.fn(() => profile),
    fetchMedia: vi.fn(widePng),
  });
  core.commands = core;
});

afterEach(async () => {
  document.documentElement.style.removeProperty('--font-scale');
  await page.viewport(414, 800);
});

for (const [width, height, zoom] of [
  [412, 915, 1],
  [375, 812, 1],
  [375, 812, 1.25],
] as const) {
  test(`mobile: the account page with a wide banner fits a ${String(width)}px screen at ${String(zoom * 100)}% zoom (#473)`, async () => {
    await page.viewport(width, height);
    document.documentElement.style.setProperty('--font-scale', String(zoom));
    await render(SettingsPanelHarness, { section: 'account', shallow: true });
    await vi.waitFor(() => {
      const banner = document.querySelector('.profile-card-cover img');
      expect(banner).not.toBeNull();
    });
    await vi.waitFor(() => {
      expect(document.querySelector('.profile-form')).not.toBeNull();
    });

    const limit = document.documentElement.clientWidth;
    const overflowing = [...document.querySelectorAll('.settings-scroll *')]
      .filter((node) => node.getBoundingClientRect().right > limit + 1)
      .map((node) => node.className);
    expect(overflowing).toEqual([]);
  });
}

test('mobile: a row with several buttons wraps them under its description', async () => {
  await page.viewport(412, 915);
  await render(SettingsPanelHarness, { section: 'account', shallow: true });
  const row = await vi.waitFor(() => {
    const found = document.getElementById('settings-file');
    if (!found) throw new Error('the row is not rendered');
    return found;
  });
  row.scrollIntoView();

  const description = row.querySelector('p')?.getBoundingClientRect();
  if (!description) throw new Error('the row has no description');
  expect(description.width).toBeGreaterThan(row.getBoundingClientRect().width * 0.6);
});
