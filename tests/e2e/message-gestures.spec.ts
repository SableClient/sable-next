import type { Locator, Page } from '@playwright/test';

import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { quietFor, NEGATIVE_SETTLE_MS } from './fixtures/settle';
import { timelineItem } from './fixtures/timeline-items';
import type { AppShell } from './pages/AppShell';
import type { FakeCoreDriver } from './pages/FakeCoreDriver';

test.use({ storageState: SIGNED_OUT, hasTouch: true, viewport: { width: 412, height: 915 } });

// The reply bar resizes the timeline, so a gesture waits for the message to stop moving.
async function center(target: Locator): Promise<{ x: number; y: number }> {
  let last = '';
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      const next = JSON.stringify(box);
      const settled = box !== null && next === last;
      last = next;
      return settled;
    })
    .toBe(true);
  const box = await target.boundingBox();
  if (!box) throw new Error('the target has no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function swipe(page: Page, target: Locator, fromX: number, toX: number): Promise<void> {
  const { y } = await center(target);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  await touch('touchStart', fromX);
  for (let step = 1; step <= 10; step += 1) {
    await touch('touchMove', fromX + ((toX - fromX) * step) / 10);
  }
  await touch('touchEnd', toX);
  await cdp.detach();
}

async function doubleTap(page: Page, target: Locator): Promise<void> {
  const { x, y } = await center(target);
  const cdp = await page.context().newCDPSession(page);
  for (let tap = 0; tap < 2; tap += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await cdp.detach();
}

async function openMessage(
  page: Page,
  app: AppShell,
  core: FakeCoreDriver,
  preferences: Record<string, unknown>
): Promise<Locator> {
  await page.addInitScript((stored) => {
    localStorage.setItem('sable-preferences', JSON.stringify(stored));
  }, preferences);
  await app.openRoom('!room:example.test');
  await expect(page.locator('.timeline-viewport:not(.initial)')).toBeVisible({ timeout: 45_000 });
  await core.emitTimelineDiff(await core.subscription(), [
    { op: 'reset', values: [timelineItem('target', 'Gesture target')] },
  ]);
  const message = page.locator('[data-item-id="target"] article.message');
  await expect(message).toBeVisible();
  return message;
}

const reactions = (page: Page) =>
  page.evaluate(() =>
    window.__e2eCalls
      .filter((call) => call.method === 'messages.react')
      .map((call) => (call.params as { key: string }).key)
  );

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'touch is driven over CDP');
});

test('default gestures reply on a left swipe, react on a double tap and leave right swipes alone', async ({
  page,
  app,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  const message = await openMessage(page, app, core, {});
  const replying = page.getByRole('button', { name: en.composer.muteReply, exact: true });
  const drawer = page.locator('#drawer-toggle');

  await swipe(page, message, 200, 340);
  await expect(drawer).toHaveAttribute('aria-pressed', 'false');
  await expect(replying).toHaveCount(0);

  await swipe(page, message, 340, 220);
  await expect(replying).toBeVisible();

  await doubleTap(page, message);
  await expect.poll(() => reactions(page)).toEqual(['❤️']);

  await swipe(page, message, 5, 340);
  await expect(drawer).toHaveAttribute('aria-pressed', 'true');
});

test('each gesture runs the action set for it', async ({ page, app, core, installRoomCore }) => {
  await installRoomCore('ready');
  const message = await openMessage(page, app, core, {
    messageSwipeAction: 'react',
    messageSwipeEndAction: 'reply',
    messageLongSwipeEndAction: 'thread',
    doubleTapAction: 'none',
    doubleTapReaction: '🔥',
  });

  await swipe(page, message, 340, 220);
  await expect.poll(() => reactions(page)).toEqual(['🔥']);

  await doubleTap(page, message);
  await quietFor(page, NEGATIVE_SETTLE_MS);
  expect(await reactions(page)).toEqual(['🔥']);

  await swipe(page, message, 100, 220);
  await expect(
    page.getByRole('button', { name: en.composer.muteReply, exact: true })
  ).toBeVisible();

  await swipe(page, message, 60, 400);
  await expect(page.getByRole('region', { name: en.timeline.thread, exact: true })).toBeVisible();
});

test('an old double tap switch turned off still does nothing', async ({
  page,
  app,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  const message = await openMessage(page, app, core, { schema: 4, doubleTapReact: false });

  await doubleTap(page, message);
  await quietFor(page, NEGATIVE_SETTLE_MS);
  expect(await reactions(page)).toEqual([]);
});
