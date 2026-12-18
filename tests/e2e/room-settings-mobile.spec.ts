import type { Page } from '@playwright/test';

import { expect, test, SIGNED_OUT } from './fixtures/test';
import { quietFor, NEGATIVE_SETTLE_MS } from './fixtures/settle';

test.use({ storageState: SIGNED_OUT, hasTouch: true, viewport: { width: 412, height: 915 } });

async function openSettings(page: Page) {
  await page
    .locator('.room-header')
    .getByRole('button', { name: /^General/ })
    .click();
  await page.getByRole('button', { name: 'More options' }).click();
  const menu = page.getByRole('dialog', { name: 'More options' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Settings' }).click();
  const settings = page.locator('.dialog-content-settings');
  await expect(settings).toBeVisible();
  return settings;
}

test('mobile: the room menu hands the settings dialog its back entry', async ({
  app,
  page,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');

  const settings = await openSettings(page);
  await quietFor(page, NEGATIVE_SETTLE_MS);
  await expect(settings).toBeVisible();

  await page.goBack();
  await expect(settings).toBeHidden();
  await expect(page.getByRole('button', { name: 'More options' })).toBeVisible();
});
