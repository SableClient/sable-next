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

  await app.composer.press('Enter');

  await expect(app.sendMessage).toBeDisabled();
  await expect(timeline.items.last()).toContainText(body);
});

test('an image keeps the description it was sent with', async ({ page, app, scratchRoom }) => {
  await app.openRoom(scratchRoom.roomId);
  await expect(app.roomHeading(scratchRoom.name)).toBeVisible();
  const image = await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 100 } });

  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'keyboard.png', mimeType: 'image/png', buffer: image });
  await page.getByRole('button', { name: 'Describe keyboard.png' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Image description' })).toBeFocused();
  await page.keyboard.type('A cat asleep on a keyboard');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await app.sendMessage.click();

  const sent = page.getByRole('button', { name: 'Open A cat asleep on a keyboard' });
  await expect(sent).toBeVisible();
  await expect(page.getByRole('button', { name: 'Describe keyboard.png' })).toBeHidden();

  await page.reload();
  await sent.press('Enter');

  const viewer = page.getByRole('dialog');
  await expect(viewer.getByRole('img', { name: 'A cat asleep on a keyboard' })).toBeVisible();
  await expect(viewer.getByText('A cat asleep on a keyboard')).toBeVisible();
});
