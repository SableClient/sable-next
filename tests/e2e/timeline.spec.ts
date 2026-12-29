import { expect, test } from './fixtures/test';

test('keeps the live subscription when another tab restores the shared session', async ({
  page,
  app,
  context,
  timeline,
  admin,
  scratchRoom,
}) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await app.openRooms();
  await expect(app.roomLink(scratchRoom.name)).toBeVisible({ timeout: 15_000 });
  await app.openRoomFromList(scratchRoom.name);
  await expect(timeline.loading).toHaveCount(0);

  const secondPage = await context.newPage();
  await secondPage.goto('/rooms');
  await expect(secondPage.getByRole('treeitem', { name: scratchRoom.name })).toBeVisible({
    timeout: 15_000,
  });

  const body = `Live after second restore ${String(Date.now())}`;
  await admin.sendMessage(scratchRoom.roomId, body);

  await page.bringToFront();

  await expect(timeline.message(body)).toBeInViewport({ timeout: 15_000 });
  await secondPage.close();
});
