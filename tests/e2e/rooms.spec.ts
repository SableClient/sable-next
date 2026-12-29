import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('creates a room and opens it', async ({ page, app, signIn }) => {
  await signIn();
  await app.openCreateRoom();

  const name = `Created room ${String(Date.now())}`;
  await app.createRoomName.fill(name);
  await app.createRoomSubmit.click();

  await expect(page).toHaveURL(/\/rooms\/.+/, { timeout: 15_000 });
  await expect(app.roomHeading(name)).toBeVisible();
  await expect(app.roomLink(name)).toBeVisible();
  await expect(page).toHaveTitle(`${name} - Sable`);
});
