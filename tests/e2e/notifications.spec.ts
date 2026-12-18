import type { Page } from '@playwright/test';
import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, GUEST_DISPLAY_NAME } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

type Raised = { title: string; body: string; tag: string };

declare global {
  interface Window {
    __e2eNotifications: Raised[];
  }
}

async function stubNotifications(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const raised: Raised[] = [];
    Object.defineProperty(window, '__e2eNotifications', { configurable: true, value: raised });

    function StubNotification(
      this: { addEventListener: () => void; close: () => void },
      title: string,
      options: { body?: string; tag?: string } = {}
    ) {
      raised.push({ title, body: options.body ?? '', tag: options.tag ?? '' });
      this.addEventListener = () => {};
      this.close = () => {};
    }
    StubNotification.permission = 'granted';
    StubNotification.requestPermission = () => Promise.resolve('granted');

    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: StubNotification,
    });
    ServiceWorkerRegistration.prototype.showNotification = (title, options = {}) => {
      raised.push({ title, body: options.body ?? '', tag: options.tag ?? '' });
      return Promise.resolve();
    };
  });
}

async function setSwitch(page: Page, label: string, checked: boolean): Promise<void> {
  await page.goto('/settings/notifications');
  const toggle = page.getByRole('switch', { name: label });
  await expect(toggle).toBeVisible({ timeout: 20_000 });
  const state = String(checked);
  if ((await toggle.getAttribute('aria-checked')) !== state) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', state);
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await stubNotifications(page);
});

for (const opened of [false, true]) {
  test(`shows ordinary channel messages in browser notifications and the inbox (opened: ${String(opened)})`, async ({
    page,
    app,
    admin,
    guest,
  }) => {
    test.fixme(
      !opened,
      'The test homeserver does not resolve $ME/$LAZY membership selectors in sliding sync.'
    );
    const roomName = `Notified ${String(Date.now())}`;
    const roomId = await guest.createRoom({ name: roomName, invite: [admin.userId] });
    await admin.join(roomId);
    await admin.sendMessage(roomId, 'Channel opened');
    await admin.request('PUT', `client/v3/pushrules/global/room/${encodeURIComponent(roomId)}`, {
      actions: ['notify'],
    });

    await app.openRooms();
    if (opened) {
      await app.openRoom(roomId);
      await expect(app.composer).toBeVisible();
    }
    await setSwitch(page, en.settings.systemNotifications, true);
    await setSwitch(page, en.settings.notificationContent, true);
    await app.openRooms();
    await page.reload();
    await expect(app.primaryNavigation).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
    await expect(page.locator(`a[href="/rooms/${roomId}"]`)).toBeVisible({ timeout: 30_000 });

    const body = `shipped the patch ${String(Date.now())}`;
    await guest.sendMessage(roomId, body);

    await expect
      .poll(
        () =>
          page.evaluate(
            (name) =>
              window.__e2eNotifications
                .filter(({ title }) => title === name)
                .map(({ title, body }) => ({ title, body })),
            roomName
          ),
        { timeout: 40_000 }
      )
      .toEqual([{ title: roomName, body: `${GUEST_DISPLAY_NAME}: ${body}` }]);

    await page.goto('/inbox');
    const entry = page
      .getByRole('region', { name: 'Notifications' })
      .getByRole('listitem')
      .filter({ hasText: body });
    await expect(entry.getByRole('link', { name: roomName })).toBeVisible();
  });
}

test('stays quiet until the switch is on', async ({ page, app, admin, guest }) => {
  const roomName = `Quiet ${String(Date.now())}`;
  const roomId = await guest.createRoom({ name: roomName, invite: [admin.userId] });
  await admin.join(roomId);
  await admin.sendMessage(roomId, 'Channel opened');

  await setSwitch(page, en.settings.systemNotifications, false);
  await app.openRooms();
  await app.openRoom(roomId);
  await expect(app.composer).toBeVisible();
  await app.openRooms();

  const body = `unheard ${String(Date.now())}`;
  await guest.sendMessage(roomId, body, {
    'm.mentions': { user_ids: [admin.userId] },
  });

  await expect(app.roomLink(roomName)).toHaveClass(/\bunread\b/, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__e2eNotifications)).toEqual([]);
});
