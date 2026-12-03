import type { Page } from '@playwright/test';

import { expect, test, SIGNED_OUT } from './fixtures/test';
import { quietFor, NEGATIVE_SETTLE_MS } from './fixtures/settle';

test.use({ storageState: SIGNED_OUT, hasTouch: true, viewport: { width: 412, height: 915 } });

const SECTIONS = [
  'General',
  'Members',
  'Permissions',
  'Abbreviations',
  'Your look',
  'Emojis & stickers',
  'Developer tools',
];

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

test('mobile: no room settings section is wider than the screen', async ({
  app,
  page,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  const settings = await openSettings(page);

  for (const name of SECTIONS) {
    await settings.getByRole('button', { name, exact: true }).click();
    await expect(settings.getByRole('button', { name: 'Back', exact: true })).toBeVisible();

    await expect
      .poll(
        () =>
          settings.evaluate((root) => {
            const limit = root.clientWidth;
            return [...root.querySelectorAll('*')]
              .filter((node) => !node.closest('.screen-reader-only'))
              .filter((node) => node.scrollWidth > limit + 1)
              .map((node) => `${node.tagName}.${node.className} ${node.scrollWidth}/${limit}`)
              .slice(0, 4);
          }),
        { message: `${name} overflows` }
      )
      .toEqual([]);

    await settings.getByRole('button', { name: 'Back', exact: true }).click();
  }
});
