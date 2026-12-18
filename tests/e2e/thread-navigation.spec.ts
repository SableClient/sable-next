import type { Page } from '@playwright/test';

import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import {
  chooseThreadPresentation,
  FORUM_ROOM_TYPE,
  FORUM_TITLE,
  threadRegion,
  threadRelation,
} from './fixtures/threads';
import { roomPath } from './pages/AppShell';

test.use({ viewport: { width: 1400, height: 900 } });

const presentations = [
  ['timeline', en.settings.threadPresentationTimeline],
  ['panel', en.settings.threadPresentationPanel],
] as const;

async function withPresentation(
  page: Page,
  label: string,
  run: () => Promise<void>
): Promise<void> {
  await chooseThreadPresentation(page, label);
  try {
    await run();
  } finally {
    await chooseThreadPresentation(page, en.settings.threadPresentationTimeline);
  }
}

test('personal pins and recent participated threads open directly from the room tree', async ({
  page,
  admin,
  guest,
}) => {
  const stamp = String(Date.now());
  const name = `Thread discovery ${stamp}`;
  const roomId = await admin.createRoom({ name, invite: [guest.userId] });
  await guest.join(roomId);
  const release = await admin.sendMessage(roomId, `Release follow-up ${stamp}`);
  await guest.sendMessage(roomId, 'Ready to ship', threadRelation(release));
  const archived = await guest.sendMessage(roomId, `Archived discussion ${stamp}`);
  await guest.sendMessage(roomId, 'A reply', threadRelation(archived));
  const welcome = await guest.sendMessage(roomId, `Welcome thread ${stamp}`);
  await guest.sendMessage(roomId, 'A reply', threadRelation(welcome));

  await page.goto(roomPath(roomId));
  const nav = page.getByRole('navigation', { name: en.nav.primary });
  await expect(
    nav.getByRole('treeitem', { name: new RegExp(`Release follow-up ${stamp}`) })
  ).toBeVisible();
  await expect(
    nav.getByRole('treeitem', { name: new RegExp(`(Archived discussion|Welcome thread) ${stamp}`) })
  ).toHaveCount(0);

  await page
    .locator('.room-header')
    .getByRole('button', { name: /^Threads/ })
    .click();
  const row = page.getByRole('listitem').filter({ hasText: `Archived discussion ${stamp}` });
  await row.getByRole('button', { name: en.timeline.threadPin }).click();
  const pinned = nav.getByRole('treeitem', { name: `Archived discussion ${stamp}` });
  await expect(pinned).toBeVisible();

  await pinned.click();
  const thread = threadRegion(page);
  await expect(thread).toBeVisible();
  await expect(thread.getByRole('heading', { name: `Archived discussion ${stamp}` })).toBeVisible();
  await thread.getByRole('button', { name: en.timeline.threadUnpin }).click();
  await expect(pinned).toHaveCount(0);
});

async function createSurface(
  admin: MatrixAdmin,
  surface: 'room' | 'forum'
): Promise<{ roomId: string; name: string }> {
  const name = `Thread navigation ${surface} ${String(Date.now())}`;
  const roomId = await admin.createRoom({
    name,
    roomType: surface === 'forum' ? FORUM_ROOM_TYPE : undefined,
  });
  for (let index = 0; index < 40; index += 1) {
    const rootId = await admin.sendMessage(
      roomId,
      `Discussion ${String(index)}`,
      surface === 'forum' ? { [FORUM_TITLE]: `Discussion ${String(index)}` } : {}
    );
    await admin.sendMessage(roomId, `A reply to ${String(index)}`, threadRelation(rootId));
  }
  return { roomId, name };
}

for (const surface of ['room', 'forum'] as const) {
  test(`${surface} thread navigation preserves the parent view and drafts`, async ({
    page,
    admin,
    timeline,
  }) => {
    const { roomId, name } = await createSurface(admin, surface);
    await page.goto(roomPath(roomId));
    const parent = page.locator(surface === 'forum' ? '.forum-main' : '.room-view > .timeline');
    if (surface === 'forum') {
      await parent.getByRole('button', { name: en.forum.newThread }).first().click();
    }
    const editor = parent.locator('[contenteditable="true"]').first();
    await expect(editor).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    if (surface === 'room') await page.locator('.room-view .members-button').click();
    await editor.fill('Unsent parent draft');

    // Named after the thread, so it stays the same button while the list re-renders around it.
    const opener = parent.getByRole('button', {
      name: surface === 'forum' ? /\bDiscussion 0\b/ : /\bA reply to 39\b/,
    });
    if (surface === 'room') {
      await timeline.scrollToBottomAndNotify();
      await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
    } else {
      // Older posts load as the list end scrolls into view, until the list reaches its start.
      await expect(async () => {
        await parent.locator('.forum-thread-open').last().scrollIntoViewIfNeeded();
        await expect(parent.locator('.forum-thread-list-more')).toHaveCount(0, { timeout: 1_000 });
      }).toPass();
    }
    await opener.scrollIntoViewIfNeeded();
    await expect(opener).toBeVisible();
    await opener.focus();
    const positionBefore = await opener.evaluate((node) => node.getBoundingClientRect().top);
    await opener.press('Enter');
    const thread = threadRegion(page);
    await expect(thread).toBeVisible();
    await expect(parent).toBeHidden();
    await expect(thread).toBeFocused();
    await expect(thread.locator('.subtitle')).toHaveText(name);
    await expect(thread.locator('.resize-handle')).toHaveCount(0);
    await expect(
      thread
        .locator('.message')
        .filter({ hasText: /A reply to \d+/ })
        .first()
    ).toBeVisible();
    await expect(page.locator('[contenteditable="true"]:visible')).toHaveCount(1);
    const threadEditor = thread.locator('[contenteditable="true"]').first();
    await threadEditor.fill('Unsent thread draft');
    await thread
      .getByRole('button', {
        name: surface === 'forum' ? en.forum.backToForum : en.timeline.backToConversation,
        exact: true,
      })
      .click();
    await expect(thread).toBeHidden();
    await expect(parent).toBeVisible();
    await expect(editor).toHaveText('Unsent parent draft');
    await expect(opener).toBeFocused();
    await expect
      .poll(() => opener.evaluate((node) => node.getBoundingClientRect().top))
      .toBeCloseTo(positionBefore, 0);
    await opener.click();
    await expect(thread).toBeVisible();
    await threadEditor.fill('Unsent thread draft');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(threadEditor).toHaveText('Unsent thread draft');
    await page.goBack();
    await expect(thread).toBeHidden();
    await expect(parent).toBeVisible();
    await expect
      .poll(() => decodeURIComponent(new URL(page.url()).pathname))
      .toBe(decodeURIComponent(roomPath(roomId)));
    await expect(editor).toHaveText('Unsent parent draft');
    await page.setViewportSize({ width: 1400, height: 900 });
    await opener.click();
    await expect(thread).toBeVisible();
    await thread.press('Escape');
    await expect(thread).toBeHidden();
  });
}

for (const [presentation, label] of presentations) {
  test(`leaving a thread restores the members drawer (${presentation})`, async ({
    page,
    app,
    admin,
    timeline,
  }) => {
    const roomId = await admin.createRoom({ name: `Thread members ${String(Date.now())}` });
    const rootId = await admin.sendMessage(roomId, 'Thread root');
    await admin.sendMessage(roomId, 'Reply', threadRelation(rootId));
    await page.setViewportSize({ width: 1280, height: 800 });

    await withPresentation(page, label, async () => {
      await app.openRoom(roomId);
      await timeline.expectRevealed();
      await expect(page.locator('.members-drawer')).toBeVisible();
      await page.locator(`[data-event-id="${rootId}"] .thread-summary`).click();
      const thread = threadRegion(page);
      await expect(thread).toBeVisible();
      await expect(page.locator('.members-drawer')).toBeHidden();
      await thread
        .getByRole('button', {
          name: presentation === 'panel' ? en.timeline.threadClose : en.timeline.backToConversation,
        })
        .click();
      await expect(page.locator('.members-drawer')).toBeVisible();
    });
  });

  test(`threads load older messages without pagination errors (${presentation})`, async ({
    page,
    app,
    admin,
    timeline,
  }) => {
    const roomId = await admin.createRoom({ name: `Thread scrollback ${String(Date.now())}` });
    const rootId = await admin.sendMessage(roomId, 'Thread root');
    for (let index = 0; index < 120; index += 1) {
      await admin.sendMessage(roomId, `Thread reply ${String(index)}`, threadRelation(rootId));
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    await withPresentation(page, label, async () => {
      await app.openRoom(roomId);
      await timeline.expectRevealed();
      await page.locator(`[data-event-id="${rootId}"] .thread-summary`).click();
      const thread = threadRegion(page);
      await expect(thread).toBeVisible();
      const oldest = thread.locator('.message').filter({ hasText: 'Thread reply 0' });
      await expect(
        thread.locator('.message').filter({ hasText: 'Thread reply 119' })
      ).toBeVisible();
      await expect(oldest).toHaveCount(0);
      await thread.locator('.viewport').hover();
      await expect(async () => {
        await page.mouse.wheel(0, -1000);
        await expect(oldest).toHaveCount(1, { timeout: 1_000 });
      }).toPass();
      await expect(thread.getByRole('alert')).toHaveCount(0);
    });
  });
}
