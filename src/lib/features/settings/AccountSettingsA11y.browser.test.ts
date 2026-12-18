import { beforeEach, expect, test, vi } from 'vitest';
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
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';
import { expectNoA11yViolations, ICONS_HIDDEN_BY_LAYOUT } from '#lib/test-support/a11y.js';

import SettingsPanelHarness from './SettingsPanelHarness.test.svelte';

const profile: ProfileView = {
  user_id: '@me:example.org',
  display_name: 'Me',
  avatar_url: null,
  real_name: 'Me',
  real_avatar_url: null,
  bio: null,
  hero_color: null,
  hero_brightness: null,
  banner_url: null,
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

beforeEach(() => {
  Object.assign(core, {
    session: { user_id: '@me:example.org', account_id: 'a1', homeserver: 'example.org' },
    encryption: null,
    userProfile: vi.fn(() => Promise.resolve(profile)),
    profile: vi.fn(() => profile),
    fetchMedia: vi.fn(() => Promise.resolve(new Uint8Array())),
  });
  core.commands = core;
});

test('the account page and both profile tabs have no accessibility violations', async () => {
  await page.viewport(1280, 900);
  const screen = await render(SettingsPanelHarness, { section: 'account', shallow: true });
  const tabs = screen.getByRole('tablist', { name: 'Profile' });
  await expect.element(tabs).toBeVisible();
  await expectNoA11yViolations(document.body, { disableRules: ICONS_HIDDEN_BY_LAYOUT });

  await tabs.getByRole('tab', { name: 'Preview' }).click();
  await expect.element(screen.getByRole('tabpanel', { name: 'Preview' })).toBeVisible();
  await expectNoA11yViolations(document.body, { disableRules: ICONS_HIDDEN_BY_LAYOUT });
});
