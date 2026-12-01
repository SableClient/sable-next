import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import '../../../styles.css';
import ActionMenuHarness from './ActionMenuHarness.test.svelte';
import ActionMenuTallHarness from './ActionMenuTallHarness.test.svelte';

test('a click outside an open menu reaches the control it lands on', async () => {
  await page.viewport(1280, 800);
  const onOutside = vi.fn();
  const screen = await render(ActionMenuHarness, { onPick: vi.fn(), onOutside });

  await screen.getByRole('button', { name: 'Room options' }).click();
  const menu = screen.getByRole('menu', { name: 'Room options' });
  await expect.element(menu).toBeVisible();

  await screen.getByRole('button', { name: 'Outside' }).click({ timeout: 2000 });

  expect(onOutside).toHaveBeenCalledOnce();
  await expect.element(menu).not.toBeInTheDocument();
});

test('a menu taller than the window stays inside it and never scrolls the page', async () => {
  await page.viewport(1100, 300);
  const screen = await render(ActionMenuTallHarness);

  await screen.getByRole('button', { name: 'Long menu' }).click();
  const menu = screen.getByRole('menu', { name: 'Long menu' });
  await expect.element(menu).toBeVisible();

  await expect
    .poll(() => menu.element().getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(window.innerHeight);
  const root = document.documentElement;
  expect(root.scrollHeight).toBeLessThanOrEqual(root.clientHeight);
});
