import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import { FORUM_ROOM_TYPE, FORUM_TITLE, threadRegion, threadRelation } from './fixtures/threads';
import { roomPath } from './pages/AppShell';

test.use({ viewport: { width: 1400, height: 900 } });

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
