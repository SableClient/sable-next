import { expect, test } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test('app settings open from the room list', async ({ page, app }) => {
  await app.openRooms();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();

  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible({
    timeout: COLD_BOOT_TIMEOUT,
  });
  await expect(page.getByRole('heading', { name: 'Account', exact: true }).first()).toBeVisible();
});

test('app settings open from a room', async ({ page, app, scratchRoom }) => {
  await app.openRoom(scratchRoom.roomId);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();

  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Account', exact: true }).first()).toBeVisible();
});

test('room settings open from the rooms list without a space', async ({
  app,
  page,
  scratchRoom,
}) => {
  await app.openRooms();
  await app.roomLink(scratchRoom.name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();

  const settings = page.getByRole('dialog', { name: scratchRoom.name });
  await expect(
    settings.getByRole('heading', { name: 'General', exact: true }).last()
  ).toBeVisible();
});
