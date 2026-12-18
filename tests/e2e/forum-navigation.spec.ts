import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import { chooseThreadPresentation, threadRegion, threadRelation } from './fixtures/threads';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

const FORUM_ROOM_TYPE = 'pl.chrome.forum';
const FORUM_TITLE = 'moe.sable.forum.title';
const REPLIES = 60;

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

for (const target of ['recent', 'older']) {
  test(`a forum reply permalink highlights the ${target} reply inside its thread`, async ({
    page,
    admin,
  }) => {
    const { roomId, replyIds } = await createForum(admin, REPLIES);
    const index = target === 'older' ? 0 : REPLIES - 11;
    const replyId = replyIds[index];
    await page.goto(permalink(roomId, replyId));
    const thread = threadRegion(page);
    await expect(thread).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
    await expect(page.locator('.forum-page')).toBeVisible();
    await expect(page.locator('.room-view')).toHaveCount(0);
    await expect(thread.locator('.highlighted')).toContainText(`Thread reply ${String(index)}`);
    await expect(thread.locator(`[data-event-id="${replyId}"]`)).toBeInViewport();
  });
}

test('a reaction permalink opens the reacted reply in its thread', async ({ page, admin }) => {
  const { roomId, replyIds } = await createForum(admin, 12);
  const replyId = replyIds[10];
  const reactionId = await admin.sendEvent(roomId, 'm.reaction', {
    'm.relates_to': { rel_type: 'm.annotation', event_id: replyId, key: '👍' },
  });
  await page.goto(permalink(roomId, reactionId));
  const thread = threadRegion(page);
  await expect(thread).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await expect(page.locator('.forum-page')).toBeVisible();
  await expect(thread.locator('.highlighted')).toContainText('Thread reply 10');
});

test('an unavailable forum permalink falls back to the event timeline', async ({ page, admin }) => {
  const { roomId } = await createForum(admin);
  const missing = `$missing${String(Date.now())}:${admin.userId.split(':').slice(1).join(':')}`;
  await page.goto(permalink(roomId, missing));
  await expect(page.locator('.room-view > .timeline')).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await expect(page.locator('.forum-page')).toHaveCount(0);
  await expect(page).toHaveURL(/timeline=events/);
  await expect(page).toHaveURL(new RegExp(`event=${encodeURIComponent(missing)}`));
});

test('opening another thread beside a linked thread drops the permalink', async ({
  page,
  admin,
}) => {
  const { roomId, replyIds } = await createForum(admin, 12);
  await admin.sendMessage(roomId, 'Still open', { [FORUM_TITLE]: 'Unfinished feature' });
  await chooseThreadPresentation(page, en.settings.threadPresentationPanel);

  try {
    const replyId = replyIds[10];
    await page.goto(permalink(roomId, replyId));
    const thread = threadRegion(page);
    await expect(thread).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
    await expect(thread).toHaveClass(/side-panel/);

    await page
      .locator('.forum-main')
      .getByRole('article')
      .filter({ hasText: 'Unfinished feature' })
      .click();

    await expect(page).not.toHaveURL(/event=/);
    await expect(thread.getByRole('heading', { name: 'Unfinished feature' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: en.forum.newThread }).first()).toBeVisible({
      timeout: COLD_BOOT_TIMEOUT,
    });
    await expect(threadRegion(page)).toHaveCount(0);
  } finally {
    await chooseThreadPresentation(page, en.settings.threadPresentationTimeline);
  }
});

test('an explicit forum event timeline still opens normally', async ({ page, admin }) => {
  const { roomId } = await createForum(admin);
  const eventId = await admin.sendMessage(roomId, 'General chatter');
  await page.goto(`${permalink(roomId, eventId)}&timeline=events`);
  await expect(page.locator('.room-view > .timeline')).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await expect(page.locator('.forum-page')).toHaveCount(0);
});

for (const layout of ['list', 'gallery']) {
  test(`a redacted forum post disappears from the ${layout}`, async ({ page, admin }) => {
    const { roomId, rootId } = await createForum(admin, 2);
    await admin.sendMessage(roomId, 'Still open', { [FORUM_TITLE]: 'Unfinished feature' });
    await page.goto(`/rooms/${encodeURIComponent(roomId)}`);
    await expect(page.getByRole('button', { name: en.forum.newThread }).first()).toBeVisible({
      timeout: COLD_BOOT_TIMEOUT,
    });
    if (layout === 'gallery')
      await page.getByRole('button', { name: en.forum.viewGallery }).click();
    const cards = page.locator('.forum-main').getByRole('article');
    const card = (title: string) =>
      cards.filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await expect(card('Finished feature')).toHaveCount(1);
    await expect(card('Unfinished feature')).toHaveCount(1);

    await admin.redact(roomId, rootId);

    await expect(card('Finished feature')).toHaveCount(0);
    await expect(card('Unfinished feature')).toHaveCount(1);
  });
}
