import type { Page } from '@playwright/test';

import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test as base } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

const test = base.extend({
  context: ({ workerSearchCorpus }, use) => use(workerSearchCorpus.context),
  page: async ({ page }, use) => {
    await use(page);
    await page.close();
  },
});

const SEARCH_FIELD = en.common.searchMessages;
const INDEXED = { timeout: COLD_BOOT_TIMEOUT };

function group(page: Page, name: string) {
  return page.getByRole('main').getByRole('heading', { name, level: 2 });
}

function anyGroup(page: Page, name: string) {
  return group(page, name).first();
}

function hit(page: Page, text: RegExp) {
  return page.locator('.hit').filter({ has: page.locator('.hit-message', { hasText: text }) });
}

function searchField(page: Page) {
  return page.getByRole('combobox', { name: SEARCH_FIELD });
}

test('a query returns hits grouped by room and opens the message it lands on', async ({ page }) => {
  await page.goto('/search');

  const field = searchField(page);
  await field.fill('welcome');

  const results = hit(page, /Welcome to/);
  await expect(results.first()).toBeVisible(INDEXED);
  await expect(anyGroup(page, 'General')).toBeVisible(INDEXED);
  await expect(anyGroup(page, 'Random')).toBeVisible(INDEXED);

  await results.first().locator('.hit-message').click();
  await expect.poll(() => new URL(page.url()).searchParams.get('event')).toMatch(/^\$/);
});
