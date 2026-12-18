import { expect, test } from './fixtures/test';

test.use({ viewport: { width: 1280, height: 800 } });

test('leaving the room while a thread is open lands on the other section', async ({
  app,
  page,
  admin,
  scratchRoom,
}) => {
  const rootId = await admin.sendMessage(scratchRoom.roomId, 'Root message');
  for (let reply = 0; reply < 3; reply += 1) {
    await admin.sendMessage(scratchRoom.roomId, `Reply ${String(reply)}`, {
      'm.relates_to': {
        rel_type: 'm.thread',
        event_id: rootId,
        is_falling_back: true,
        'm.in_reply_to': { event_id: rootId },
      },
    });
  }
  await app.openRoom(scratchRoom.roomId);
  await page.getByRole('button', { name: /\d+ repl/ }).click();
  await expect(page.getByRole('region', { name: 'Thread', exact: true })).toBeVisible();

  await page.getByRole('treeitem', { name: 'Direct messages' }).first().click();

  await expect(page).toHaveURL(/\/direct$/);
  await expect(page.getByRole('region', { name: 'Thread', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Direct messages' }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/direct$/);
});

test('confirming a leave from its dialog lands on the room list', async ({
  app,
  page,
  admin,
  scratchRoom,
}) => {
  await app.openRoom(scratchRoom.roomId);
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Leave room' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();

  await expect(page).toHaveURL(/\/rooms$/);
  await expect(page.getByRole('treeitem', { name: scratchRoom.name })).toHaveCount(0);
  await expect(page).toHaveURL(/\/rooms$/);
  expect((await admin.roomsByName()).has(scratchRoom.name)).toBe(false);
});
