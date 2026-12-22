import { expect, test } from './fixtures/test';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('sends a message with Enter, keeps the timeline at latest, and keeps it after a reload', async ({
  page,
  app,
  timeline,
  scratchRoom,
}) => {
  await app.openRoom(scratchRoom.roomId);
  await expect(app.roomHeading(scratchRoom.name)).toBeVisible();

  const body = `Composed with Enter ${String(Date.now())}`;
  await app.composer.fill(body);
  await app.composer.press('Enter');

  await timeline.expectMessageSettled(body);
  await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
  await expect(app.composer).toHaveText('');

  await page.reload();

  await timeline.expectMessageSettled(body);
});

test('does not send an empty message', async ({ app, timeline, scratchRoom }) => {
  await app.openRoom(scratchRoom.roomId);
  await expect(app.roomHeading(scratchRoom.name)).toBeVisible();
  const body = `Only message ${String(Date.now())}`;
  await app.composer.fill(body);
  await app.composer.press('Enter');
  await timeline.expectMessageSettled(body);
  const newest = await timeline.items.last().innerText();

  await app.composer.press('Enter');

  await expect(app.sendMessage).toBeDisabled();
  await expect(timeline.items.last()).toHaveText(newest, { useInnerText: true });
});
