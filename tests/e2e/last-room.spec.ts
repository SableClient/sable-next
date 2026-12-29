import type { Page } from '@playwright/test';

import { registerUser } from './fixtures/continuwuity';
import { LOGIN_PASSWORD } from './fixtures/loginAccount';
import { MatrixAdmin } from './fixtures/matrix';
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { COLD_BOOT_TIMEOUT, roomPath } from './pages/AppShell';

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
});
