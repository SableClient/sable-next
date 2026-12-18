import type { Locator, Page } from '@playwright/test';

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

function chips(scope: Page | Locator) {
  return scope.getByRole('list', { name: en.search.activeFilters }).getByRole('listitem');
}

function searchField(page: Page) {
  return page.getByRole('combobox', { name: SEARCH_FIELD });
}

function orderControl(page: Page) {
  return page.getByRole('combobox', { name: en.search.order });
}

async function chooseOrder(page: Page, label: string): Promise<void> {
  await orderControl(page).click();
  await page.getByRole('option', { name: label }).click();
}

async function awaitIndexed(page: Page): Promise<void> {
  await searchField(page).fill('welcome');
  await expect(hit(page, /Welcome to/).first()).toBeVisible({
    timeout: 60_000,
  });
}

test('the room header button and the search shortcut open a search panel scoped to that room', async ({
  page,
  app,
}) => {
  await app.openRooms();
  await app.openRoomFromList('General');
  await page.waitForURL(/\/rooms\/.+/);
  const roomUrl = page.url();

  await page.getByRole('button', { name: en.common.searchMessages }).click();

  const panel = page.getByRole('complementary', { name: en.common.searchMessages });
  await expect(chips(panel)).toHaveText(/in:\s*General/);
  await expect(searchField(page)).toBeFocused();
  await expect(searchField(page)).toHaveValue('');
  await searchField(page).fill('message');
  await expect(panel.locator('.hit-row').first()).toBeVisible(INDEXED);
  expect(page.url()).toBe(roomUrl);

  await panel.getByRole('button', { name: en.search.close }).click();
  await expect(panel).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+f');
  await expect(chips(panel)).toHaveText(/in:\s*General/);
  await expect(searchField(page)).toBeFocused();
  expect(page.url()).toBe(roomUrl);
});

test('message search from a space sidebar starts scoped to that space', async ({
  page,
  searchCorpus,
}) => {
  await page.goto(`/space/${encodeURIComponent(searchCorpus.clubId)}`);

  await page.getByRole('link', { name: en.nav.messageSearch }).click();

  await expect(page).toHaveURL(/\/search\?q=/);
  await expect(chips(page)).toHaveText(/space:\s*Club/);
});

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

test('the query and sort order survive a reload through the url', async ({ page }) => {
  await page.goto('/search');
  await searchField(page).fill('welcome');
  await expect(page).toHaveURL(/q=welcome/);
  await chooseOrder(page, en.search.orderOldest);
  await expect(page).toHaveURL(/order=oldest/);

  await page.reload();

  await expect(searchField(page)).toHaveValue('welcome');
  await expect(page).toHaveURL(/order=oldest/);
  await expect(hit(page, /Welcome to/).first()).toBeVisible(INDEXED);
});

test('a query with no matches says so instead of staying blank', async ({ page }) => {
  await page.goto('/search');

  await searchField(page).fill('zzzznothingmatches');

  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    /^(No messages matched|Nothing found yet)\./
  );
  await expect(page.locator('.empty')).toBeVisible();
});

test('arrow down from the field reaches the results and enter opens one', async ({ page }) => {
  await page.goto('/search');
  await awaitIndexed(page);

  await searchField(page).press('ArrowDown');
  await expect(page.locator('.hit-row').first()).toBeFocused();

  await page.keyboard.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('event')).toMatch(/^\$/);
});
