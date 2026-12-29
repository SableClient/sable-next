import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { ProfileView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

import { core } from '#lib/core/__mocks__/context.js';

import ExtendedProfileSettings from './ExtendedProfileSettings.svelte';

afterEach(async () => {
  await page.viewport(414, 800);
});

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

test('blocked user IDs stay hidden until the list is opened', async () => {
  Object.assign(core, {
    session: { user_id: '@me:example.org' },
    rpc: {
      account: {
        contacts: vi.fn().mockResolvedValue([]),
        ignoredUsers: vi.fn().mockResolvedValue(['@troll:example.org']),
      },
    },
  });
  const screen = await render(ExtendedProfileSettings, { profile });

  const summary = screen.getByText('1 blocked user');
  await expect.element(summary).toBeVisible();
  await expect.element(screen.getByText('@troll:example.org')).not.toBeVisible();

  await userEvent.click(summary);

  await expect.element(screen.getByText('@troll:example.org')).toBeVisible();
});
