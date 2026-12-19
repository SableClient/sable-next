import type { Page } from '@playwright/test';

import type { MatrixAdmin } from './fixtures/matrix';
import { expect, SIGNED_OUT, test } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

async function notificationCount(account: MatrixAdmin, roomId: string): Promise<number> {
  const filter = JSON.stringify({
    room: { rooms: [roomId], timeline: { limit: 0 }, state: { types: [] } },
    presence: { types: [] },
    account_data: { types: [] },
  });
  const sync = await account.request<{
    rooms?: {
      join?: Record<string, { unread_notifications?: { notification_count?: number } }>;
    };
  }>('GET', `client/v3/sync?timeout=0&set_presence=offline&filter=${encodeURIComponent(filter)}`);
  return sync.rooms?.join?.[roomId]?.unread_notifications?.notification_count ?? 0;
}

async function presenceOf(
  account: MatrixAdmin
): Promise<{ presence: string; status_msg?: string }> {
  return account.request('GET', `client/v3/presence/${encodeURIComponent(account.userId)}/status`);
}

async function background(page: Page, kind: 'blur' | 'hidden'): Promise<void> {
  await page.evaluate((kind) => {
    if (kind === 'blur') {
      window.dispatchEvent(new CustomEvent('test-window-focus', { detail: false }));
      window.dispatchEvent(new Event('blur'));
    } else {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  }, kind);
}

async function foreground(page: Page, kind: 'blur' | 'hidden'): Promise<void> {
  await page.evaluate((kind) => {
    if (kind === 'blur') {
      window.dispatchEvent(new CustomEvent('test-window-focus', { detail: true }));
      window.dispatchEvent(new Event('focus'));
    } else {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    }
  }, kind);
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    let focused = true;
    document.hasFocus = () => focused;
    window.addEventListener('test-window-focus', (event) => {
      focused = (event as CustomEvent<boolean>).detail;
    });
  });
});

async function openActiveRoom(
  page: Page,
  app: import('./pages/AppShell').AppShell,
  timeline: import('./pages/RoomTimeline').RoomTimeline,
  account: MatrixAdmin,
  guest: MatrixAdmin
): Promise<string> {
  const roomId = await account.createRoom({
    name: `Activity ${String(Date.now())}`,
    invite: [guest.userId],
  });
  await guest.join(roomId);
  await guest.sendMessage(roomId, 'Room opened');
  await app.openRoom(roomId);
  await timeline.expectRevealed({ timeout: 30_000 });
  await expect(timeline.message('Room opened')).toBeInViewport();
  await expect.poll(() => notificationCount(account, roomId)).toBe(0);
  return roomId;
}

test('background messages stay unread until focus returns', async ({
  page,
  app,
  timeline,
  guest,
  freshLogin,
}) => {
  const account = await freshLogin();
  const roomId = await openActiveRoom(page, app, timeline, account, guest);
  await expect.poll(async () => (await presenceOf(account)).presence).toBe('online');

  await background(page, 'blur');
  await expect.poll(async () => (await presenceOf(account)).presence).toBe('unavailable');

  await guest.sendMessage(roomId, 'Arrived in the background');
  await expect(timeline.message('Arrived in the background')).toBeInViewport();
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
  await expect.poll(() => notificationCount(account, roomId)).toBe(1);

  await foreground(page, 'blur');
  await expect.poll(() => notificationCount(account, roomId)).toBe(0);
  await expect.poll(async () => (await presenceOf(account)).presence).toBe('online');
});

for (const kind of ['blur', 'hidden'] as const) {
  test(`keeps a jump to missed messages after ${kind}`, async ({
    page,
    app,
    timeline,
    guest,
    freshLogin,
  }) => {
    const account = await freshLogin();
    const roomId = await openActiveRoom(page, app, timeline, account, guest);

    await background(page, kind);
    await guest.sendMessage(roomId, 'Missed message 0');
    await expect(timeline.message('Missed message 0')).toBeInViewport();
    for (let index = 1; index < 30; index += 1) {
      await guest.sendMessage(roomId, `Missed message ${String(index)}`);
    }
    await expect(timeline.message('Missed message 29')).toBeInViewport();
    await expect(timeline.message('Missed message 0')).not.toBeInViewport();
    const jump = page.getByRole('button', { name: 'Jump to unread' });
    await expect(jump).toBeVisible();
    // A sync batching more than its 20 event limit reloads the timeline past the first missed
    // message, and then the count is unknown until the jump loads it.
    await expect(jump).toContainText(/30 new messages|New messages/);
    await expect.poll(() => notificationCount(account, roomId)).toBe(30);

    await foreground(page, kind);
    await expect(jump).toBeVisible();
    await expect.poll(() => notificationCount(account, roomId)).toBe(30);

    await jump.click();
    await expect(timeline.message('Missed message 0')).toBeInViewport();
    await expect.poll(() => notificationCount(account, roomId)).toBeLessThan(30);
    await timeline.scrollToBottomAndNotify();
    await expect(page.getByRole('button', { name: 'Jump to unread' })).toHaveCount(0);
    await expect.poll(() => notificationCount(account, roomId)).toBe(0);
  });
}

for (const choice of [
  { name: 'manual offline status', presence: 'offline', sendPresence: true, expected: 'offline' },
  {
    name: 'manual away status',
    presence: 'unavailable',
    sendPresence: true,
    expected: 'unavailable',
  },
  { name: 'presence privacy', presence: 'online', sendPresence: false, expected: 'offline' },
] as const) {
  test(`keeps ${choice.name} when window focus changes`, async ({
    page,
    app,
    timeline,
    guest,
    homeserverProxy,
    proxiedLogin,
  }) => {
    await page.addInitScript(
      (preferences) => {
        localStorage.setItem('sable-preferences', JSON.stringify(preferences));
      },
      {
        presence: choice.presence,
        sendPresence: choice.sendPresence,
        presenceStatusMessage: 'Back later',
      }
    );
    const account = await proxiedLogin();
    const roomId = await openActiveRoom(page, app, timeline, account, guest);
    const statusMessage = choice.sendPresence ? 'Back later' : null;
    const expectPresence = () =>
      expect
        .poll(async () => {
          const { presence, status_msg: message } = await presenceOf(account);
          return { presence, message: message ?? null };
        })
        .toEqual({ presence: choice.expected, message: statusMessage });
    await expectPresence();
    homeserverProxy.clearRequests();

    await background(page, 'blur');
    await guest.sendMessage(roomId, 'While away');
    await expect.poll(() => notificationCount(account, roomId)).toBe(1);
    await expectPresence();

    // The read receipt that follows makes Continuwuity mark the account online whatever it asked for.
    await foreground(page, 'blur');
    await expect.poll(() => notificationCount(account, roomId)).toBe(0);
    expect(homeserverProxy.count(/set_presence=online/)).toBe(0);
    expect(homeserverProxy.countWithBody(/PUT [^ ]*\/presence\//, '"presence":"online"')).toBe(0);
  });
}
