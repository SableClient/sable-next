import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import { FORUM_ROOM_TYPE, FORUM_TITLE, threadRegion, threadRelation } from './fixtures/threads';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.use({ viewport: { width: 1280, height: 900 } });

type Forum = {
  roomId: string;
  rootId: string;
  replyIds: string[];
};

async function createForum(admin: MatrixAdmin, replies = 0): Promise<Forum> {
  const roomId = await admin.createRoom({
    name: `Forum navigation ${String(Date.now())}`,
    roomType: FORUM_ROOM_TYPE,
  });
  const rootId = await admin.sendMessage(roomId, 'Original body', {
    [FORUM_TITLE]: 'Finished feature',
  });
  const replyIds: string[] = [];
  for (let index = 0; index < replies; index += 1) {
    replyIds.push(
      await admin.sendMessage(roomId, `Thread reply ${String(index)}`, threadRelation(rootId))
    );
  }
  return { roomId, rootId, replyIds };
}

function permalink(roomId: string, eventId: string): string {
  return `/rooms/${encodeURIComponent(roomId)}?event=${encodeURIComponent(eventId)}`;
}

test('a forum post permalink opens its thread and closes back to the forum', async ({
  page,
  admin,
}) => {
  const { roomId, rootId } = await createForum(admin, 3);
  await page.goto(permalink(roomId, rootId));
  const thread = threadRegion(page);
  await expect(thread).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await expect(page.locator('.forum-page')).toBeVisible();
  await expect(page.locator('.room-view')).toHaveCount(0);
  await expect(thread.locator(`[data-event-id="${rootId}"]`)).toBeVisible();
  await thread.getByRole('button', { name: en.forum.backToForum, exact: true }).click();
  await expect(thread).toHaveCount(0);
  await expect(page).not.toHaveURL(/event=/);
  await expect(page.getByRole('list', { name: en.forum.threads, exact: true })).toBeVisible();
});
