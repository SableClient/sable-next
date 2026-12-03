import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT, hasTouch: true });

test('mobile: the space create menu opens the selected destination', async ({
  page,
  installRoomCore,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await installRoomCore('spaces');
  await page.goto(`/space/${encodeURIComponent('!alpha:example.test')}`);

  await page.getByRole('button', { name: en.nav.newMenu }).click();
  const menu = page.getByRole('dialog', { name: en.nav.newMenu });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: en.nav.createRoomInSpace }).click();

  await expect(page).toHaveURL(/\/create-room$/);
});
