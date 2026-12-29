import { afterEach, expect, test, vi } from 'vitest';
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

import { settingsCategories } from '#lib/settings/registry.js';
import { applyDeploymentLocks, setPreference } from '#lib/settings/preferences.svelte.js';

import SettingsCategorySections from './SettingsCategorySections.svelte';

afterEach(async () => {
  await page.viewport(414, 800);
  setPreference('textScale', 1);
  setPreference('emoticonToEmoji', false);
  localStorage.removeItem('sable-preferences');
});

function storedTextScale(): number | undefined {
  const stored = JSON.parse(localStorage.getItem('sable-preferences') ?? '{}') as {
    textScale?: number;
  };
  return stored.textScale;
}

test('a size setting takes a typed percentage and clamps it', async () => {
  const category = settingsCategories.find((entry) => entry.id === 'accessibility');
  if (!category) throw new Error('the accessibility category is missing');
  const screen = await render(SettingsCategorySections, { category });
  const field = screen.getByRole('spinbutton', { name: 'Text size in percent' });

  await userEvent.fill(field.element(), '120');
  await userEvent.keyboard('{Enter}');
  await expect.poll(storedTextScale).toBe(1.2);

  await userEvent.fill(field.element(), '900');
  await userEvent.keyboard('{Enter}');
  await expect.element(field).toHaveValue(150);
  await expect.poll(storedTextScale).toBe(1.5);
});

test('a setting locked by the deployment is disabled with a hint', async () => {
  const category = settingsCategories.find((entry) => entry.id === 'accessibility');
  if (!category) throw new Error('the accessibility category is missing');
  applyDeploymentLocks({ textScale: 1.2 });
  const screen = await render(SettingsCategorySections, { category });

  await expect
    .element(screen.getByRole('spinbutton', { name: 'Text size in percent' }))
    .toBeDisabled();
  await expect.element(screen.getByText('Managed by your organization').first()).toBeVisible();
});

test('a category with tabs shows one tab at a time and opens the tab of a focused row', async () => {
  const developer = settingsCategories.find((entry) => entry.id === 'developer');
  if (!developer) throw new Error('the developer category is missing');
  const items = developer.items.filter(
    (item) => item.key === 'developerTools' || item.key === 'showTranslationStrings'
  );
  const category = {
    ...developer,
    tabs: [
      { id: 'first', name: 'settings.developerTabOverview' },
      { id: 'second', name: 'settings.developerTabLogs' },
    ],
    sections: [
      { id: 'one', name: 'settings.developerStatusTitle' },
      { id: 'two', name: 'settings.developerLogsTitle', tab: 'second' },
    ],
    items: items.map((item) => ({
      ...item,
      gatedBy: undefined,
      section: item.key === 'developerTools' ? 'one' : 'two',
    })),
    targets: [],
  };
  const screen = await render(SettingsCategorySections, {
    category,
    focus: 'show-translation-strings',
  });

  await expect
    .element(screen.getByRole('tab', { name: 'Logs' }))
    .toHaveAttribute('aria-selected', 'true');
  await expect.element(screen.getByRole('switch', { name: /translation/i })).toBeVisible();
  expect(screen.getByRole('switch', { name: 'Enable developer tools' }).query()).toBeNull();

  await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
  await expect
    .element(screen.getByRole('switch', { name: 'Enable developer tools' }))
    .toBeVisible();
  expect(screen.getByRole('switch', { name: /translation/i }).query()).toBeNull();
});
