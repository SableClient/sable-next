import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import { threadRegion, threadRelation } from './fixtures/threads';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.use({ viewport: { width: 1280, height: 900 } });

const REPLIES = 60;

async function createThread(
  admin: MatrixAdmin,
  replies: number
): Promise<{ roomId: string; rootId: string; replyIds: string[] }> {
  const roomId = await admin.createRoom({ name: `Thread links ${String(Date.now())}` });
  const rootId = await admin.sendMessage(roomId, 'Original discussion');
  const replyIds: string[] = [];
  for (let index = 0; index < replies; index += 1) {
    replyIds.push(
      await admin.sendMessage(roomId, `Thread reply ${String(index)}`, threadRelation(rootId))
    );
  }
  return { roomId, rootId, replyIds };
}

test('a link to a thread reply opens and highlights it in the thread', async ({
  app,
  page,
  admin,
}) => {
  const { roomId, replyIds } = await createThread(admin, 12);
  const link = `https://matrix.to/#/${roomId}/${replyIds[10]}`;
  await admin.sendMessage(roomId, link, {
    format: 'org.matrix.custom.html',
    formatted_body: `<a href="${link}">Linked thread reply</a>`,
  });
  await app.openRoom(roomId);
  await page.getByRole('link', { name: 'Linked thread reply' }).click();

  const thread = threadRegion(page);
  await expect(thread).toBeVisible();
  await expect(thread.locator(`[data-event-id="${replyIds[10]}"]`)).toBeInViewport();
  await expect(thread.locator('.highlighted')).toContainText('Thread reply 10');
  await thread.getByRole('button', { name: en.timeline.backToConversation, exact: true }).click();
  await expect(thread).toBeHidden();
  await expect(page.locator('.room-view > .timeline')).toBeVisible();
});

test('a direct link to an unloaded thread reply opens on its context', async ({ page, admin }) => {
  const { roomId, replyIds } = await createThread(admin, REPLIES);
  await page.goto(`/rooms/${encodeURIComponent(roomId)}?event=${encodeURIComponent(replyIds[0])}`);

  const thread = threadRegion(page);
  await expect(thread).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await expect(thread.locator(`[data-event-id="${replyIds[0]}"]`)).toBeInViewport();
  await expect(thread.locator('.highlighted')).toContainText('Thread reply 0');
});

test('an external thread reply link opens the thread', async ({ app, page, admin }) => {
  const { roomId, replyIds } = await createThread(admin, 12);
  await app.openMatrixToLink(roomId, replyIds[10]);
  await expect(page).toHaveURL(/\?event=/, { timeout: COLD_BOOT_TIMEOUT });

  const thread = threadRegion(page);
  await expect(thread).toBeVisible();
  await expect(thread.locator('.highlighted')).toContainText('Thread reply 10');
});

test('an ordinary message link stays in the room timeline', async ({ app, page, admin }) => {
  const roomId = await admin.createRoom({ name: `Thread links ${String(Date.now())}` });
  const ids: string[] = [];
  for (let index = 0; index < 20; index += 1) {
    ids.push(await admin.sendMessage(roomId, `General ${String(index)}`));
  }
  await app.openPermalink(roomId, ids[8]);

  await expect(page.locator('.room-view > .timeline .highlighted')).toContainText('General 8');
  await expect(page.locator('.room-view > .timeline .highlighted')).toBeInViewport();
  await expect(threadRegion(page)).toHaveCount(0);
});
