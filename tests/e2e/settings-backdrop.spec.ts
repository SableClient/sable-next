import { expect, test } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.use({ viewport: { width: 1280, height: 900 } });

test('settings opens over the room that was switched to', async ({ page, app, admin }) => {
  const first = `Backdrop first ${String(Date.now())}`;
  const second = `Backdrop second ${String(Date.now())}`;
  const firstId = await admin.createRoom({ name: first });
  await admin.sendMessage(firstId, 'First room opened');
  const secondId = await admin.createRoom({ name: second });
  await admin.sendMessage(secondId, 'Second room opened');
  await app.openRoom(firstId);
  await expect(page.locator('.room-header')).toContainText(first);

  await app.roomLink(second).click();
  await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(secondId)}$`));
  await expect(page.locator('.room-header')).toContainText(second);

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();

  await expect(page.locator('.room-header')).toContainText(second);
});

test('settings opens over a permalink without dropping the anchor', async ({
  page,
  app,
  admin,
}) => {
  const name = `Backdrop permalink ${String(Date.now())}`;
  const roomId = await admin.createRoom({ name });
  const eventIds: string[] = [];
  for (let index = 0; index < 8; index += 1) {
    eventIds.push(await admin.sendMessage(roomId, `Permalink message ${String(index)}`));
  }
  await app.openPermalink(roomId, eventIds[5]);
  await expect(page).toHaveURL(/event=/);

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible({
    timeout: COLD_BOOT_TIMEOUT,
  });
  await expect(page.locator('.room-header')).toContainText(name);

  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/event=/);
});
