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
