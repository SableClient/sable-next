import { expect, test } from './fixtures/test';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('the composer keeps one draft per room across an in-app switch', async ({
  app,
  admin,
  scratchRoom,
}) => {
  const otherName = `Elsewhere ${String(Date.now())}`;
  const otherId = await admin.createRoom({ name: otherName });
  await admin.sendMessage(otherId, 'Other room opened');

  await app.openRoom(scratchRoom.roomId);
  await app.composer.fill('draft in first');

  await app.openRoomFromList(otherName);
  await expect(app.composer).toHaveText('');
  await app.composer.fill('draft in second');

  await app.openRoomFromList(scratchRoom.name);
  await expect(app.composer).toHaveText('draft in first');

  await app.composer.press('ControlOrMeta+z');
  await app.openRoomFromList(otherName);
  await expect(app.composer).toHaveText('draft in second');
});

test('undo after a room switch does not bring back the previous room text', async ({
  app,
  admin,
  scratchRoom,
}) => {
  const otherName = `Elsewhere ${String(Date.now())}`;
  const otherId = await admin.createRoom({ name: otherName });
  await admin.sendMessage(otherId, 'Other room opened');

  await app.openRoom(scratchRoom.roomId);
  await app.composer.fill('only in first');

  await app.openRoomFromList(otherName);
  await expect(app.composer).toHaveText('');
  await app.composer.click();
  await app.composer.press('ControlOrMeta+z');
  await expect(app.composer).toHaveText('');
});
