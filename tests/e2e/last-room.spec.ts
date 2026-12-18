import type { Page } from '@playwright/test';

import { registerUser } from './fixtures/continuwuity';
import { LOGIN_PASSWORD } from './fixtures/loginAccount';
import { MatrixAdmin } from './fixtures/matrix';
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { AppShell, COLD_BOOT_TIMEOUT } from './pages/AppShell';

function roomPath(roomId: string): string {
  return `/rooms/${encodeURIComponent(roomId)}`;
}

async function createRoom(
  admin: MatrixAdmin,
  label: string
): Promise<{ id: string; name: string }> {
  const name = `${label} ${String(Date.now())}`;
  const id = await admin.createRoom({ name });
  // Sync orders rooms by activity, so an empty one can stay outside the window.
  await admin.sendMessage(id, `${name} opened`);
  return { id, name };
}

async function savedRoom(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith('sable-last-room:'));
    return key === undefined ? null : localStorage.getItem(key);
  });
}

test('restores the last room on startup', async ({ page, admin, app }) => {
  const room = await createRoom(admin, 'Restored');
  await page.goto(roomPath(room.id));
  await expect(app.roomHeading(room.name)).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await page.goto('/rooms');
  await expect(app.primaryNavigation).toBeVisible();
  await page.goto('/');

  await expect(page).toHaveURL(roomPath(room.id), { timeout: COLD_BOOT_TIMEOUT });
  await expect(app.roomHeading(room.name)).toBeVisible();
});

test('disabling restoration opens the room list', async ({ page, admin, app }) => {
  const room = await createRoom(admin, 'Unrestored');
  await page.goto(roomPath(room.id));
  await expect(app.roomHeading(room.name)).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await page.goto('/settings/sidebar');
  const setting = page.getByRole('switch', { name: 'Restore last viewed room', exact: true });
  await expect(setting).toBeChecked({ timeout: COLD_BOOT_TIMEOUT });

  try {
    await setting.click();
    await expect(setting).not.toBeChecked();
    await page.goto('/');

    await expect(page).toHaveURL(/\/rooms$/);
    await expect(app.primaryNavigation).toBeVisible();
    await expect(page).toHaveURL(/\/rooms$/);
  } finally {
    await page.goto('/settings/sidebar');
    if (!(await setting.isChecked())) await setting.click();
    await expect(setting).toBeChecked();
  }
});

test('opening another room updates the saved room', async ({ page, admin, app }) => {
  const first = await createRoom(admin, 'First saved');
  const second = await createRoom(admin, 'Second saved');
  await page.goto(roomPath(first.id));
  await expect(app.roomHeading(first.name)).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await page.goto(roomPath(second.id));

  await expect(page).toHaveURL(roomPath(second.id));
  await expect(app.roomHeading(second.name)).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL(roomPath(second.id), { timeout: COLD_BOOT_TIMEOUT });
});

test('opens the room list when no room is saved', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/rooms$/, { timeout: COLD_BOOT_TIMEOUT });
});

type Unavailable = {
  admin: MatrixAdmin;
  guest: MatrixAdmin;
  page: Page;
  app: AppShell;
  roomId: string;
  name: string;
};

const unavailable = {
  left: async ({ admin, page, roomId, name }: Unavailable) => {
    await page.goto(roomPath(roomId));
    await page.getByRole('button', { name: 'More options' }).click();
    await page.getByRole('menuitem', { name: 'Leave room' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    await expect(page.getByRole('treeitem', { name })).toHaveCount(0);
    expect((await admin.roomsByName()).has(name)).toBe(false);
  },
  'left on another device': async ({ admin, roomId }: Unavailable) => {
    await admin.request('POST', `client/v3/rooms/${encodeURIComponent(roomId)}/leave`, {});
  },
  invited: async ({ admin, guest, page, roomId, name }: Unavailable) => {
    await admin.request('POST', `client/v3/rooms/${encodeURIComponent(roomId)}/leave`, {});
    await guest.invite(roomId, admin.userId);
    await expect(page.getByRole('button', { name: `Accept invite to ${name}` })).toBeVisible({
      timeout: 15_000,
    });
  },
  tombstoned: async ({ guest, page, roomId, name }: Unavailable) => {
    await guest.upgradeRoom(roomId);
    await expect(page.getByRole('button', { name: `Dismiss replaced room ${name}` })).toBeVisible({
      timeout: 15_000,
    });
  },
};

for (const [state, makeUnavailable] of Object.entries(unavailable)) {
  test(`skips unavailable rooms: ${state}`, async ({ page, admin, guest, app }) => {
    const name = `Unavailable ${state} ${String(Date.now())}`;
    const roomId = await guest.createRoom({ name, invite: [admin.userId] });
    await guest.sendMessage(roomId, `${name} opened`);
    await admin.join(roomId);
    await page.goto(roomPath(roomId));
    await expect(app.roomHeading(name)).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
    await expect.poll(() => savedRoom(page)).toBe(roomId);
    await page.goto('/rooms');
    await expect(app.primaryNavigation).toBeVisible();

    await makeUnavailable({ admin, guest, page, app, roomId, name });
    await page.goto('/');

    await expect(page).toHaveURL(/\/rooms$/, { timeout: COLD_BOOT_TIMEOUT });
    await expect(app.primaryNavigation).toBeVisible();
    await expect(page).toHaveURL(/\/rooms$/);
  });
}

test('ignores another account’s saved room', async ({ page, admin }) => {
  const room = await createRoom(admin, 'Foreign saved');
  await page.addInitScript((savedRoomId) => {
    localStorage.setItem('sable-last-room:other-account', savedRoomId);
  }, room.id);
  await page.goto('/');

  await expect(page).toHaveURL(/\/rooms$/, { timeout: COLD_BOOT_TIMEOUT });
});

test.describe('after signing in', () => {
  test.use({ storageState: SIGNED_OUT });

  async function requestRoom(
    page: Page,
    baseUrl: string,
    label: string
  ): Promise<{ username: string; path: string }> {
    const username = `afterlogin-${label}-${String(Date.now())}`;
    const session = await registerUser(baseUrl, username, LOGIN_PASSWORD);
    const owner = new MatrixAdmin(baseUrl, session.accessToken, session.userId);
    const roomId = await owner.createRoom({ name: `Requested ${username}` });
    const eventId = await owner.sendMessage(roomId, 'Requested message');
    const path = `${roomPath(roomId)}?event=${encodeURIComponent(eventId)}`;
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/, { timeout: COLD_BOOT_TIMEOUT });
    return { username, path };
  }

  test('preserves the requested room after login', async ({ page, auth, homeserver }) => {
    const { username, path } = await requestRoom(page, homeserver.baseUrl, 'room');
    await auth.open(homeserver.baseUrl);
    await expect(auth.moreMethodsButton).toBeVisible({ timeout: 60_000 });
    await auth.revealPasswordLogin();
    await auth.signInWithPassword(username, LOGIN_PASSWORD);
    await auth.finishSetup(new RegExp(`${path.replace(/[$?]/g, '\\$&')}$`));

    await expect(page).toHaveURL(path);
  });

  test('preserves the requested room during setup', async ({ page, auth, homeserver }) => {
    const { username, path } = await requestRoom(page, homeserver.baseUrl, 'setup');
    await auth.open(homeserver.baseUrl);
    await expect(auth.moreMethodsButton).toBeVisible({ timeout: 60_000 });
    await auth.revealPasswordLogin();
    await auth.signInWithPassword(username, LOGIN_PASSWORD);

    await expect(page).toHaveURL(/\/setup(?:\/|$)/, { timeout: 30_000 });
    expect(
      await page.evaluate(() =>
        Object.values<string>(sessionStorage).filter((value) => value.startsWith('/rooms/'))
      )
    ).toEqual([path]);
  });
});
