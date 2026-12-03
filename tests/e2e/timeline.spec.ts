import { expect, test, SIGNED_OUT } from './fixtures/test';
import { TIMELINE_MESSAGE_COUNT, TIMELINE_ROOM_NAME } from './fixtures/continuwuity';

test('mobile timeline truncates a long emote sender instead of scrolling sideways', async ({
  page,
  app,
  timeline,
  admin,
  scratchRoom,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await app.openRooms();
  await app.openRoomFromList(scratchRoom.name);
  await expect(timeline.loading).toHaveCount(0);
  const body = `long emote sender ${String(Date.now())}`;

  await admin.sendEvent(scratchRoom.roomId, 'm.room.message', { msgtype: 'm.emote', body });

  const emote = page.locator('.emote').filter({ hasText: body });
  await expect(emote).toBeVisible();
  const sender = emote.locator('.sender');
  const sideways = await sender.evaluate((node) => {
    node.textContent = `* ${'a'.repeat(200)}`;
    const viewport = node.closest('.viewport');
    if (!viewport) throw new Error('timeline viewport not found');
    return viewport.scrollWidth - viewport.clientWidth;
  });

  expect(sideways).toBe(0);
});

test.describe('signed in as the shared account', () => {
  test.use({ storageState: SIGNED_OUT });

  test('loads a real room at latest and preserves the viewport while paginating', async ({
    page,
    app,
    timeline,
    homeserver,
    signIn,
  }) => {
    await page.setViewportSize({ width: 1280, height: 420 });
    await signIn();
    await expect(app.roomLink(TIMELINE_ROOM_NAME)).toBeVisible({ timeout: 15_000 });
    await app.openRoomFromList(TIMELINE_ROOM_NAME);
    await expect(page).toHaveURL(`/rooms/${encodeURIComponent(homeserver.timelineRoomId)}`);

    const latest = timeline.message(`Timeline message ${String(TIMELINE_MESSAGE_COUNT - 1)}`);
    await expect(latest).toBeInViewport({ timeout: 15_000 });
    await expect
      .poll(() =>
        timeline.viewport.evaluate((element) => ({
          distance: element.scrollHeight - element.scrollTop - element.clientHeight,
          overflow: element.scrollHeight > element.clientHeight,
        }))
      )
      .toEqual({ distance: 0, overflow: true });
    await expect(timeline.loading).toHaveCount(0);

    await expect.poll(() => timeline.scrollableHeight(), { timeout: 15_000 }).toBeGreaterThan(300);
    const oldestRenderedMessage = async (): Promise<number> =>
      timeline.items.evaluateAll((items) => {
        const indexes = items.flatMap((item) => {
          const match = item.textContent.match(/Timeline message (\d+)/);
          return match ? [Number(match[1])] : [];
        });
        return Math.min(...indexes);
      });
    const initialOldestMessage = await oldestRenderedMessage();
    await timeline.wheelUp(200);
    await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
    const wheelUpUntilOlder = async (than: number): Promise<void> => {
      await expect
        .poll(
          async () => {
            await timeline.wheelUp(400);
            await timeline.waitForScrollSettled();
            return oldestRenderedMessage();
          },
          { timeout: 15_000 }
        )
        .toBeLessThan(than);
    };
    await wheelUpUntilOlder(initialOldestMessage);

    const beforeOldestMessage = await oldestRenderedMessage();
    await wheelUpUntilOlder(beforeOldestMessage);

    await timeline.waitForScrollSettled();
    await expect.poll(() => timeline.visibleItems().count()).toBeGreaterThan(0);
    const anchor = await timeline.fullyVisibleAnchor({ skip: 1 });

    await timeline.dispatchWheel(-200);
    await timeline.notifyScroll();

    // Real messages wrap to variable heights; re-measurement settles within a
    // couple of pixels.
    await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
  });
});

test('keeps the live subscription when another tab restores the shared session', async ({
  page,
  app,
  context,
  timeline,
  admin,
  scratchRoom,
}) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await app.openRooms();
  await expect(app.roomLink(scratchRoom.name)).toBeVisible({ timeout: 15_000 });
  await app.openRoomFromList(scratchRoom.name);
  await expect(timeline.loading).toHaveCount(0);

  const secondPage = await context.newPage();
  await secondPage.goto('/rooms');
  await expect(secondPage.getByRole('treeitem', { name: scratchRoom.name })).toBeVisible({
    timeout: 15_000,
  });

  const body = `Live after second restore ${String(Date.now())}`;
  await admin.sendMessage(scratchRoom.roomId, body);

  await page.bringToFront();

  await expect(timeline.message(body)).toBeInViewport({ timeout: 15_000 });
  await secondPage.close();
});
