import { expect, test } from './fixtures/test';

test('mobile timeline truncates a long emote sender instead of scrolling sideways', async ({
  page,
  app,
  timeline,
  admin,
  scratchRoom,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await app.openRooms();
  await app.openRoomFromList(scratchRoom.name);
  await expect(timeline.loading).toHaveCount(0);
  const body = `long emote sender ${String(Date.now())}`;

  await admin.sendEvent(scratchRoom.roomId, 'm.room.message', { msgtype: 'm.emote', body });

  const emote = page.locator('.emote').filter({ hasText: body });
  await expect(emote).toBeVisible();
  const sender = emote.locator('.sender');
  const sideways = await sender.evaluate((node) => {
    node.textContent = `* ${'a'.repeat(200)}`;
    const viewport = node.closest('.viewport');
    if (!viewport) throw new Error('timeline viewport not found');
    return viewport.scrollWidth - viewport.clientWidth;
  });

  expect(sideways).toBe(0);
});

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
