import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test } from './fixtures/test';
import {
  chooseThreadPresentation,
  FORUM_ROOM_TYPE,
  FORUM_TITLE,
  threadRegion,
  threadRelation,
} from './fixtures/threads';

test.use({ viewport: { width: 900, height: 800 }, hasTouch: true });

for (const surface of ['room', 'forum'] as const) {
  test(`${surface} panel preference follows the viewport without losing the draft`, async ({
    app,
    page,
    admin,
  }) => {
    const title = 'Discussion about the next release '.repeat(8).trim();
    const roomId = await admin.createRoom({
      name: `Thread panel ${surface} ${String(Date.now())}`,
      roomType: surface === 'forum' ? FORUM_ROOM_TYPE : undefined,
    });
    const rootId = await admin.sendMessage(
      roomId,
      title,
      surface === 'forum' ? { [FORUM_TITLE]: title } : {}
    );
    for (let index = 0; index < 12; index += 1) {
      await admin.sendMessage(
        roomId,
        `Reply ${String(index + 1)} to the release discussion`,
        threadRelation(rootId)
      );
    }
    await page.setViewportSize({ width: 1400, height: 900 });
    await chooseThreadPresentation(page, en.settings.threadPresentationPanel);
    await app.openRoom(roomId, { settled: surface === 'room' });
    const parent = page.locator(surface === 'forum' ? '.forum-main' : '.room-view > .timeline');
    if (surface === 'room') await page.locator('.room-view .members-button').click();
    if (surface === 'forum') {
      await parent.getByRole('button', { name: en.forum.newThread }).first().click();
    }
    await expect(parent.locator('[contenteditable="true"]').first()).toBeVisible();
    const opener =
      surface === 'forum'
        ? parent.getByRole('button', { name: /Discussion about the next release/ })
        : parent.locator('.thread-summary');
    await expect(opener).toHaveCount(1);
    await opener.click();
    const thread = threadRegion(page);
    await expect(parent).toBeVisible();
    await expect(thread).toHaveClass(/side-panel/);
    await expect(thread.getByRole('button', { name: en.timeline.jumpToOriginal })).toBeVisible();
    await thread.getByRole('button', { name: en.timeline.jumpToOriginal }).click();
    await expect(thread.locator('.thread-original')).toBeVisible();
    await expect(thread.getByRole('slider', { name: en.timeline.resizeThread })).toBeVisible();
    const editor = thread.locator('[contenteditable="true"]').first();
    await editor.fill('Keep my thread draft');
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(parent).toBeHidden();
    await expect(thread).not.toHaveClass(/side-panel/);
    await expect(editor).toHaveText('Keep my thread draft');
    const dimensions = await thread.evaluate((node) => {
      const headerButton = node.querySelector('.panel-header-button');
      if (!headerButton) throw new Error('Missing thread navigation button');
      const composerButtons = [...node.querySelectorAll('.composer-stack .icon-button-small')];
      return {
        overflow: node.scrollWidth - node.clientWidth,
        header: headerButton.getBoundingClientRect().width,
        composer: composerButtons.map((button) => {
          const hit = getComputedStyle(button, '::after');
          return (
            button.getBoundingClientRect().width - parseFloat(hit.left) - parseFloat(hit.right)
          );
        }),
      };
    });
    expect(dimensions.overflow).toBeLessThanOrEqual(1);
    expect(dimensions.header).toBeGreaterThanOrEqual(44);
    expect(dimensions.composer.every((width) => width >= 44)).toBe(true);
    await expect(thread.locator('.composer-row')).toBeVisible();
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect(parent).toBeVisible();
    await expect(editor).toHaveText('Keep my thread draft');
    await thread.getByRole('button', { name: en.timeline.threadClose, exact: true }).click();
    await expect(thread).toBeHidden();
  });
}
