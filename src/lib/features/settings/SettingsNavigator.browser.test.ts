import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';

import SettingsNavigator from './SettingsNavigator.svelte';
import SettingsNavigatorHarness from './SettingsNavigatorHarness.test.svelte';

afterEach(async () => {
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    document.documentElement.style.removeProperty(`--safe-area-inset-${edge}`);
  }
  await page.viewport(414, 800);
});

async function mount() {
  await page.viewport(1280, 900);
  Object.assign(core, { session: { user_id: '@me:example.org' }, encryption: null });
  core.commands = core;
  const screen = await render(SettingsNavigatorHarness, { component: SettingsNavigator });
  const field = screen.getByRole('searchbox', { name: 'Search settings' });
  const results = screen.getByRole('list', { name: 'Search settings' }).getByRole('listitem');
  return { screen, field, results };
}

test.each([
  [1280, 900],
  [412, 915],
])('custom panel search links work at %s x %s', async (width, height) => {
  const { screen, field } = await mount();
  await page.viewport(width, height);
  await userEvent.fill(field.element(), 'quick CSS');
  const css = screen.getByRole('link', { name: /Quick CSS/ });
  await expect.element(css).toBeVisible();
  expect(css.element().getAttribute('href')).toBe('/settings/appearance?focus=quick-css');

  await userEvent.fill(field.element(), 'key backup');
  const backup = screen.getByRole('link', { name: /Key backup/ });
  await expect.element(backup).toBeVisible();
  expect(backup.element().getAttribute('href')).toBe('/settings/devices?focus=key-backup-heading');

  await userEvent.fill(field.element(), 'display name');
  const mention = screen.getByRole('link', { name: /Display name/ });
  await expect.element(mention).toBeVisible();
  expect(mention.element().getAttribute('href')).toBe(
    '/settings/notifications?focus=mention-display_name'
  );
});
