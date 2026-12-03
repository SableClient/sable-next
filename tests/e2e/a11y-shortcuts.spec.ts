import type { Page } from '@playwright/test';

import { expect, test } from './fixtures/test';

const REGIONS = {
  spaces: '[data-focus-region="spaces"]',
  rooms: '[data-focus-region="rooms"]',
  timeline: '[role="feed"]',
  composer: '[data-focus-region="composer"]',
  panel: '[data-focus-region="panel"]',
} as const;

async function expectFocusIn(page: Page, name: keyof typeof REGIONS): Promise<void> {
  const selector = REGIONS[name];
  await expect(page.locator(`${selector}:has(:focus), ${selector}:focus`)).toHaveCount(1);
}

test.beforeEach(async ({ app, page, scratchRoom }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await app.openRoom(scratchRoom.roomId);
  await expect(app.composer).toBeVisible({ timeout: 30_000 });
});

test('Alt+Shift+C, T, R and S focus the composer, timeline, room list and spaces', async ({
  app,
  page,
}) => {
  await app.composer.focus();
  await page.keyboard.press('Alt+Shift+T');
  await expectFocusIn(page, 'timeline');
  await page.keyboard.press('Alt+Shift+C');
  await expect(app.composer).toBeFocused();
  await page.keyboard.press('Alt+Shift+R');
  await expectFocusIn(page, 'rooms');
  await page.keyboard.press('Alt+Shift+S');
  await expectFocusIn(page, 'spaces');
  await page.keyboard.press('Alt+Shift+C');
  await expect(app.composer).toBeFocused();
});

test('the region shortcuts work from inside the composer', async ({ app, page }) => {
  for (const [key, name] of [
    ['Alt+Shift+T', 'timeline'],
    ['Alt+Shift+R', 'rooms'],
    ['Alt+Shift+S', 'spaces'],
  ] as const) {
    await app.composer.focus();
    await page.keyboard.press(key);
    await expectFocusIn(page, name);
  }
});

test('F6 and Shift+F6 cycle the regions and wrap', async ({ app, page }) => {
  await page.locator(REGIONS.spaces).locator('[tabindex="0"]').focus();

  for (const name of ['rooms', 'timeline'] as const) {
    await page.keyboard.press('F6');
    await expectFocusIn(page, name);
  }
  await page.keyboard.press('F6');
  await expect(app.composer).toBeFocused();
  await page.keyboard.press('F6');
  await expectFocusIn(page, 'panel');
  await page.keyboard.press('F6');
  await expectFocusIn(page, 'spaces');

  await page.keyboard.press('Shift+F6');
  await expectFocusIn(page, 'panel');
  await page.keyboard.press('Shift+F6');
  await expect(app.composer).toBeFocused();
});

test('clicking a room in the list focuses its message field', async ({ admin, app, page }) => {
  const name = `Other ${String(Date.now())}`;
  const roomId = await admin.createRoom({ name });
  await admin.sendMessage(roomId, 'Other room opened');
  await app.roomLink(name).click();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(roomId)));
  await expect(app.composer).toBeFocused();
});

test('opening a room from the command palette focuses its heading', async ({
  admin,
  app,
  page,
}) => {
  const name = `Other ${String(Date.now())}`;
  const roomId = await admin.createRoom({ name });
  await admin.sendMessage(roomId, 'Other room opened');
  await expect(app.roomLink(name)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('ControlOrMeta+k');
  const dialog = page.getByRole('dialog', { name: 'Jump to room' });
  await dialog.getByRole('combobox').fill(name);
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(new RegExp(encodeURIComponent(roomId)));
  await expect(app.roomHeading(name)).toBeFocused();
});

test('the profile editor tabs move and select with the arrow keys', async ({ page }) => {
  await page.goto('/settings/account');
  const tabs = page.getByRole('tablist', { name: 'Profile' });
  const edit = tabs.getByRole('tab', { name: 'Edit' });
  const preview = tabs.getByRole('tab', { name: 'Preview' });
  await edit.focus();

  await page.keyboard.press('ArrowRight');
  await expect(preview).toBeFocused();
  await expect(preview).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(edit).toBeFocused();
  await expect(edit).toHaveAttribute('aria-selected', 'true');
});
