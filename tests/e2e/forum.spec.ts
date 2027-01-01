import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test } from './fixtures/test';

test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 900 });
});

test('a topic older than the sync window is paged in', async ({ page, admin }) => {
  const roomId = await admin.createRoom({
    name: `Forum buried ${String(Date.now())}`,
    roomType: 'pl.chrome.forum',
  });
  const rootId = await admin.sendMessage(roomId, 'Buried topic');
  for (let index = 0; index < 25; index += 1) {
    await admin.sendMessage(roomId, `Reply ${String(index)}`, {
      'm.relates_to': { rel_type: 'm.thread', event_id: rootId },
    });
  }

  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);

  const threads = page.getByRole('list', { name: 'Threads' });
  await expect(threads).toBeVisible({ timeout: 30_000 });
  await expect(threads).toContainText('Buried topic');
});

test('a forum asks to accept its rules before posting', async ({ page, admin }) => {
  const name = `Forum rules ${String(Date.now())}`;
  const roomId = await admin.createRoom({ name, roomType: 'pl.chrome.forum' });
  await admin.sendMessage(roomId, 'First topic');
  await admin.sendStateEvent(roomId, 'computer.gingershaped.msc4534.rules', '', {
    rules: { 'm.text': [{ body: 'Be kind to each other.' }] },
    require_acceptance: true,
    version: 1,
  });

  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);

  const dialog = page.getByRole('dialog', { name: en.room.rulesHeading.replace('{{name}}', name) });
  await expect(dialog).toContainText('Be kind to each other.', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByText(en.room.rulesBanner)).toBeVisible();
  await expect(page.getByRole('button', { name: en.forum.newThread })).toHaveCount(0);
  await page.getByRole('button', { name: en.room.rulesView }).click();
  await dialog.getByRole('button', { name: en.room.rulesAccept }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: en.forum.newThread })).toBeVisible();
});
