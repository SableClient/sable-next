import type { Page } from '@playwright/test';
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

function fields(page: Page) {
  return {
    input: page.getByLabel('Add a keyword'),
    add: page.locator('.keyword-form').getByRole('button', { name: 'Add', exact: true }),
  };
}

function keyword(page: Page, text: string) {
  return page.locator('.keywords .settings-item-list li').filter({ hasText: text });
}

test.describe('against the homeserver', () => {
  test.use({ storageState: SIGNED_OUT });

  let account: MatrixAdmin;

  test.beforeEach(async ({ page, freshLogin }) => {
    test.setTimeout(120_000);
    account = await freshLogin();
    await page.goto('/settings/notifications');
    await expect(page.getByLabel('Add a keyword')).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  });

  test('adding a keyword writes a push rule and lists it', async ({ page }) => {
    const { input, add } = fields(page);
    const word = `urgent${String(Date.now())}`;

    await expect(page.getByText('No keywords yet.')).toBeVisible();

    await input.fill(word);
    await add.click();

    await expect(keyword(page, word)).toBeVisible();
    await expect(input).toHaveValue('');
    await expect(page.getByText('No keywords yet.')).toHaveCount(0);

    await expect
      .poll(() =>
        account.pushRules().then((rules) => (rules.global.content ?? []).map((r) => r.pattern))
      )
      .toContain(word);
  });
});
