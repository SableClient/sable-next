import { expect, test } from './fixtures/test';

test.use({ viewport: { width: 1280, height: 800 } });

test('the composer controls fit beside the sidebar footer', async ({ page, app, scratchRoom }) => {
  await app.openRoom(scratchRoom.roomId);

  const composer = await page.locator('.composer-after').first().boundingBox();
  const tools = await page.getByRole('navigation', { name: 'Quick tools' }).boundingBox();
  if (!composer || !tools) throw new Error('The composer and the sidebar footer are not laid out.');

  expect(composer.y).toBeGreaterThanOrEqual(tools.y);
  expect(composer.y + composer.height).toBeLessThanOrEqual(tools.y + tools.height);
});
