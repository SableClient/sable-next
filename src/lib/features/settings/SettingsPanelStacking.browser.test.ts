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
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';

import SettingsPanelHarness from './SettingsPanelHarness.test.svelte';

beforeEach(() => {
  Object.assign(core, { session: { user_id: '@me:example.org' }, encryption: null });
  core.commands = core;
});

afterEach(async () => {
  await page.viewport(414, 800);
});

function layer(surface: Element): number {
  return Number(getComputedStyle(surface).zIndex);
}

test('mobile: a dialog raised from settings takes the top', async () => {
  await page.viewport(412, 915);
  const screen = await render(SettingsPanelHarness, { section: 'personas', shallow: true });

  await userEvent.click(screen.getByRole('button', { name: 'New profile' }));

  await expect.poll(() => document.querySelectorAll('.dialog-content-settings').length).toBe(2);
  const [settings, editor] = document.querySelectorAll('.dialog-content-settings');
  expect(layer(editor)).toBeGreaterThan(layer(settings));
  const name = editor.querySelector<HTMLInputElement>('input[name="persona-name"]');
  if (!name) throw new Error('the persona editor has no name field');
  await userEvent.fill(name, 'Nadia');
  expect(name.value).toBe('Nadia');
});

test('a menu opened inside a dialog takes the top', async () => {
  await page.viewport(1280, 900);
  const screen = await render(SettingsPanelHarness, { section: 'language', shallow: true });
  const dialog = document.querySelector('.dialog-content-settings');
  if (!dialog) throw new Error('the settings dialog is not rendered');

  const trigger = dialog.querySelector<HTMLElement>('[aria-haspopup="listbox"]');
  if (!trigger) throw new Error('the page has no dropdown');
  await userEvent.click(trigger);

  const menu = await vi.waitFor(() => {
    const surface = document.querySelector('.menu-surface');
    if (!surface) throw new Error('the menu is not open');
    return surface;
  });
  expect(layer(menu)).toBeGreaterThan(layer(dialog));
  await userEvent.click(screen.getByRole('option').first());
  await expect.poll(() => document.querySelector('.menu-surface')).toBeNull();
});
