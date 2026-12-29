import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { expectNoA11yViolations } from '#lib/test-support/a11y.js';
import { setCurrentLanguage } from '#lib/language.svelte.js';
import AuthRailHarness from './AuthRailHarness.test.svelte';

afterEach(() => {
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    document.documentElement.style.removeProperty(`--safe-area-inset-${edge}`);
  }
  document.documentElement.dir = 'ltr';
  setCurrentLanguage('en', 'ltr');
});

for (const width of [1280, 390]) {
  test(`focus starts at the heading (${String(width)}px)`, async () => {
    await page.viewport(width, 844);
    const screen = await render(AuthRailHarness);
    const heading = screen.getByRole('heading', { name: 'Sign in', exact: true });
    await expect.element(heading).toHaveFocus();
    await userEvent.tab();
    await expect.element(screen.getByRole('textbox', { name: 'Account provider' })).toHaveFocus();
    document.getElementById('new-username')?.focus();
    expect(screen.getByRole('textbox', { name: 'New username' }).elements()).toHaveLength(0);
    await expect.element(screen.getByRole('textbox', { name: 'Account provider' })).toHaveFocus();
    await expectNoA11yViolations(screen.container);
  });
}

test('Next and Back focus the active heading', async () => {
  const screen = await render(AuthRailHarness);
  await userEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));
  await expect.element(screen.getByRole('heading', { name: 'Create account' })).toHaveFocus();
  await expectNoA11yViolations(screen.container);
  await userEvent.tab();
  await expect.element(screen.getByRole('textbox', { name: 'New username' })).toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
  await expect.element(screen.getByRole('heading', { name: 'Sign in', exact: true })).toHaveFocus();
});
