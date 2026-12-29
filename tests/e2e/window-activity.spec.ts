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
