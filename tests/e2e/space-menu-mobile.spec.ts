import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.use({
  storageState: SIGNED_OUT,
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
});

test('mobile: the space create menu opens the selected destination', async ({
  page,
  app,
  spaceTree,
}) => {
  await page.goto(`/space/${encodeURIComponent(spaceTree.alphaId)}`);

  await page.getByRole('button', { name: en.nav.newMenu }).click();
  const menu = page.getByRole('dialog', { name: en.nav.newMenu });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: en.nav.createRoomInSpace }).click();

  await expect(page).toHaveURL(/\/create-room$/);
  await expect(page.getByRole('main').getByText('Alpha', { exact: true })).toBeVisible();

  const name = `Menu room ${String(Date.now())}`;
  await app.createRoomName.fill(name);
  await app.createRoomSubmit.click();
  await expect(page).toHaveURL(/\/space\//, { timeout: COLD_BOOT_TIMEOUT });
  await expect
    .poll(
      async () => {
        const roomId = (await spaceTree.account.roomsByName()).get(name);
        return roomId === undefined
          ? undefined
          : (await spaceTree.account.spaceChild(spaceTree.alphaId, roomId)).via;
      },
      { timeout: 30_000 }
    )
    .toBeDefined();
});
