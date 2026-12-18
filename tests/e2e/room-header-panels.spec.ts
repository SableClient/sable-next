import en from '../../src/locales/en.json' with { type: 'json' };
import { threadRelation } from './fixtures/threads';
import { expect, test } from './fixtures/test';

test.use({ viewport: { width: 1400, height: 900 } });

test('a side panel opens beside the timeline and leaves the room header in place', async ({
  app,
  page,
  scratchRoom,
}) => {
  await app.openRoom(scratchRoom.roomId);
  const threads = page
    .getByRole('toolbar', { name: en.room.actionsLabel })
    .getByRole('button', { name: en.timeline.threadsOpen });
  await expect(threads).toBeVisible();
  const before = await threads.boundingBox();

  await threads.click();
  const panel = page.getByRole('complementary', { name: en.timeline.threadsTitle });
  await expect(panel).toBeVisible();
  const after = await threads.boundingBox();

  expect(after).toEqual(before);
  const room = await page.getByRole('main', { name: en.timeline.label }).boundingBox();
  const aside = await panel.boundingBox();
  if (room === null || aside === null) throw new Error('the room and its panel must have bounds');
  expect(aside.x + aside.width).toBeCloseTo(room.x + room.width, 0);
});

test('a thread side panel keeps its width beside the timeline', async ({
  app,
  page,
  admin,
  scratchRoom,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('sable-preferences', JSON.stringify({ threadPresentation: 'panel' }));
  });
  const rootId = await admin.sendMessage(scratchRoom.roomId, 'Root message');
  for (const reply of ['a reply', 'another reply', 'a last reply']) {
    await admin.sendMessage(scratchRoom.roomId, reply, threadRelation(rootId));
  }
  await app.openRoom(scratchRoom.roomId);

  await page.locator('.thread-summary').first().click();
  const panel = page.getByRole('region', { name: en.timeline.thread, exact: true });
  await expect(panel).toBeVisible();

  const room = await page.getByRole('main', { name: en.timeline.label }).boundingBox();
  const thread = await panel.boundingBox();
  if (room === null || thread === null) throw new Error('the room and its thread must have bounds');
  const rem = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  );
  expect(thread.width).toBeCloseTo(27.5 * rem, 0);
  expect(thread.x + thread.width).toBeCloseTo(room.x + room.width, 0);
});
