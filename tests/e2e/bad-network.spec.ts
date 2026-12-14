import { expect, test, SIGNED_OUT } from './fixtures/test';

const SEND = /PUT \/_matrix\/client\/v3\/rooms\/[^ ]*\/send\//;
const SYNC = /\/sync\b/;

test.use({ storageState: SIGNED_OUT });

test.beforeEach(async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('a message shows at once while the server is slow, then sends', async ({
  page,
  app,
  timeline,
  homeserverProxy,
  proxiedLogin,
}) => {
  const account = await proxiedLogin();
  const roomId = await account.createRoom({ name: `Slow send ${String(Date.now())}` });
  await account.sendMessage(roomId, 'Welcome to the room');
  await app.openRoom(roomId);
  await expect(timeline.message('Welcome to the room')).toBeVisible({ timeout: 20_000 });

  homeserverProxy.delay(SEND, 8_000);
  const body = `Slow send ${String(Date.now())}`;
  await app.composer.fill(body);
  await app.composer.press('Enter');

  await expect(timeline.message(body)).toBeVisible({ timeout: 1_000 });
  const sending = page.getByRole('status').filter({ hasText: 'Sending…' });
  await expect(sending).toBeVisible();
  await expect(sending).toBeHidden({ timeout: 30_000 });
});

test('a dead connection says it is connecting, then recovers', async ({
  page,
  app,
  timeline,
  homeserverProxy,
  proxiedLogin,
}) => {
  const account = await proxiedLogin();
  const roomId = await account.createRoom({ name: `Dead link ${String(Date.now())}` });
  await account.sendMessage(roomId, 'Welcome to the room');
  await app.openRoom(roomId);
  await expect(timeline.message('Welcome to the room')).toBeVisible({ timeout: 20_000 });

  homeserverProxy.delay(SYNC, 120_000, { times: 1_000 });
  homeserverProxy.fail(SEND, 502, { times: 1_000 });
  const body = `Dead link ${String(Date.now())}`;
  await app.composer.fill(body);
  await app.composer.press('Enter');

  await expect(timeline.message(body)).toBeVisible({ timeout: 1_000 });
  const banner = page.getByRole('alert').filter({ hasText: 'Connecting…' });
  await expect(banner).toBeVisible({ timeout: 60_000 });

  homeserverProxy.reset();

  await expect(banner).toBeHidden({ timeout: 120_000 });
  await expect(page.getByRole('status').filter({ hasText: /Sending…|Retrying…/ })).toBeHidden({
    timeout: 60_000,
  });
});
