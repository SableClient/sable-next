import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';
import {
  chooseThreadPresentation,
  FORUM_ROOM_TYPE,
  FORUM_TITLE,
  threadRegion,
  threadRelation,
} from './fixtures/threads';
import { roomPath } from './pages/AppShell';
import { timelineItem } from './fixtures/timeline-items';

test.use({ viewport: { width: 900, height: 800 }, hasTouch: true });

test.describe('on mobile', () => {
  test.use({ viewport: { width: 412, height: 839 } });

  async function swipe(page: import('@playwright/test').Page, fromX: number, toX: number) {
    const cdp = await page.context().newCDPSession(page);
    const y = 450;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    await touch('touchStart', fromX);
    for (let step = 1; step <= 8; step += 1) {
      await touch('touchMove', fromX + ((toX - fromX) * step) / 8);
    }
    await touch('touchEnd', toX);
    await cdp.detach();
  }

  test('a thread covers the timeline and a swipe right closes it', async ({
    app,
    page,
    admin,
    scratchRoom,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'touch is driven over CDP');
    const rootId = await admin.sendMessage(scratchRoom.roomId, 'Root message');
    await admin.sendMessage(scratchRoom.roomId, 'a reply', threadRelation(rootId));
    await app.openRooms();
    await app.roomLink(scratchRoom.name).click();
    await expect(page).toHaveURL(new RegExp(`${roomPath(scratchRoom.roomId)}$`));
    await expect(page.locator('.timeline-viewport:not(.initial)')).toBeVisible();

    await page.locator('.thread-summary').first().click();
    const panel = threadRegion(page);
    await expect(panel).toBeVisible();

    const box = await panel.boundingBox();
    if (!box) throw new Error('the panel has no box');
    expect(box.x).toBe(0);
    expect(box.width).toBe(page.viewportSize()?.width);

    await swipe(page, 40, 300);

    await expect(panel).toBeHidden();
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page).toHaveURL(new RegExp(`${roomPath(scratchRoom.roomId)}$`));
  });

  test('swiping right leaves a sidebar thread and then opens the sidebar', async ({
    app,
    page,
    admin,
    guest,
    scratchRoom,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'touch is driven over CDP');
    const title = `Release follow-up ${String(Date.now())}`;
    await admin.invite(scratchRoom.roomId, guest.userId);
    await guest.join(scratchRoom.roomId);
    const release = await admin.sendMessage(scratchRoom.roomId, title);
    await guest.sendMessage(scratchRoom.roomId, 'Ready to ship', threadRelation(release));
    await app.openRoom(scratchRoom.roomId);
    await page.getByRole('button', { name: /^Back to rooms/ }).click();

    const sidebarThread = page.locator('.navigation-panel').getByRole('treeitem', { name: title });
    const panel = threadRegion(page);
    const drawer = page.locator('#drawer-toggle');
    await expect(sidebarThread).toBeVisible();
    await sidebarThread.click();
    await expect(panel).toBeVisible();

    await swipe(page, 40, 320);
    await expect(panel).toBeHidden();
    await expect(drawer).toHaveAttribute('aria-pressed', 'false');
    await expect(page).toHaveURL(new RegExp(`${roomPath(scratchRoom.roomId)}$`));

    await swipe(page, 40, 320);
    await expect(drawer).toHaveAttribute('aria-pressed', 'true');
    await expect(panel).toBeHidden();
  });
});

test.describe('in place of the room', () => {
  test.use({ viewport: { width: 1400, height: 800 } });

  test('a right-click opens one message menu while a thread is open', async ({
    app,
    page,
    admin,
    scratchRoom,
  }) => {
    const rootId = await admin.sendMessage(scratchRoom.roomId, 'Root message');
    await admin.sendMessage(scratchRoom.roomId, 'a reply', threadRelation(rootId));
    await app.openRoom(scratchRoom.roomId);

    await page.locator('.thread-summary').first().click();
    await expect(threadRegion(page)).toBeVisible();

    await page.locator('.thread-view .message').first().click({ button: 'right' });
    await expect(page.locator('.message-menu').first()).toBeVisible();
    await expect(page.locator('.message-menu')).toHaveCount(1);
  });
});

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

test.describe('with the core failing to load a thread', () => {
  test.use({ storageState: SIGNED_OUT });

  for (const context of ['desktop', 'mobile'] as const) {
    test(`${context} failed thread loading retries while keeping the draft`, async ({
      app,
      page,
      core,
      installRoomCore,
    }) => {
      if (context === 'mobile') await page.setViewportSize({ width: 390, height: 844 });
      await installRoomCore('thread_error');
      await app.openRoom('!room:example.test');
      await core.emitTimelineDiff(await core.subscription(), [
        {
          op: 'reset',
          values: [
            {
              ...timelineItem('root', 'Release discussion'),
              thread_summary: {
                num_replies: 2,
                latest_body: 'A reply',
                latest_sender: '@bob:example.test',
                latest_emotes: [],
              },
            },
          ],
        },
      ]);
      await page.locator('.thread-summary').click();
      const thread = threadRegion(page);
      const editor = thread.locator('[contenteditable="true"]').first();
      await expect(thread.getByRole('heading', { name: 'Release discussion' })).toBeVisible();
      await editor.fill('Keep draft after retry');
      await expect(thread.getByRole('button', { name: en.common.tryAgain })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath('thread-failed.png') });
      await thread.getByRole('button', { name: en.common.tryAgain }).click();
      await expect(thread.getByRole('button', { name: en.common.tryAgain })).toHaveCount(0);
      await expect(thread.locator('.message').first()).toBeVisible();
      await expect(editor).toHaveText('Keep draft after retry');
    });
  }
});
