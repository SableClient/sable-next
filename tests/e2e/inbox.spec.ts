import { expect, test, GUEST_DISPLAY_NAME, SIGNED_OUT } from './fixtures/test';
import { registerUser } from './fixtures/continuwuity';
import { LOGIN_PASSWORD } from './fixtures/loginAccount';
import { MatrixAdmin } from './fixtures/matrix';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test('lists rooms that named us, and opens one', async ({ page, app, admin, guest }) => {
  const roomName = `Mentioned ${String(Date.now())}`;
  const roomId = await guest.createRoom({ name: roomName, invite: [admin.userId] });
  await admin.join(roomId);
  await guest.sendMessage(roomId, `${admin.userId}: take a look`, {
    'm.mentions': { user_ids: [admin.userId] },
  });

  await app.openInbox();

  // Scoped to the page body: the sidebar lists the same rooms.
  const inbox = page.getByRole('main');
  await expect(inbox.getByRole('heading', { name: 'Notifications' })).toBeVisible({
    timeout: COLD_BOOT_TIMEOUT,
  });
  const row = inbox.getByRole('listitem').filter({ hasText: roomName });
  await expect(row).toBeVisible({ timeout: 15_000 });

  await row.getByRole('link', { name: roomName }).click();
  await expect(page).toHaveURL((url) => url.pathname.endsWith(encodeURIComponent(roomId)));
});

test('answers a pending invitation from the invites tab', async ({ page, app, admin, guest }) => {
  const roomName = `Design crew ${String(Date.now())}`;
  const roomId = await guest.createRoom({
    name: roomName,
    topic: 'Where the redesign happens.',
    invite: [admin.userId],
  });

  await app.openInbox();

  const inbox = page.getByRole('main');
  await inbox.getByRole('tab', { name: 'Invites', exact: true }).click();
  await expect(inbox.getByRole('heading', { name: /Pending invites/ })).toBeVisible({
    timeout: COLD_BOOT_TIMEOUT,
  });

  const card = inbox.getByRole('listitem').filter({ hasText: roomName });
  await expect(
    card.getByText(new RegExp(`Invited by (${GUEST_DISPLAY_NAME}|guest-|@guest-)`))
  ).toBeVisible();
  await expect(card.getByText('Where the redesign happens.')).toBeVisible();

  await card.getByRole('button', { name: 'Accept' }).click();

  await expect
    .poll(() => admin.request<{ joined_rooms: string[] }>('GET', 'client/v3/joined_rooms'), {
      timeout: 15_000,
    })
    .toEqual(expect.objectContaining({ joined_rooms: expect.arrayContaining([roomId]) }));
});

test('marks a room read from its row', async ({ page, app, admin, guest }) => {
  const roomName = `Unread ${String(Date.now())}`;
  const roomId = await guest.createRoom({ name: roomName, invite: [admin.userId] });
  await admin.join(roomId);
  await guest.sendMessage(roomId, `${admin.userId}: unread please`, {
    'm.mentions': { user_ids: [admin.userId] },
  });

  await app.openInbox();
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: roomName });
  await expect(row).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });

  await row.getByRole('button', { name: `Mark ${roomName} as read` }).click();

  await expect(row).toHaveCount(0);
});

for (const { isSpace, approve } of [
  { isSpace: false, approve: true },
  { isSpace: false, approve: false },
  { isSpace: true, approve: true },
  { isSpace: true, approve: false },
]) {
  test(`${approve ? 'approves' : 'denies'} a pending ${isSpace ? 'space' : 'room'} join request`, async ({
    page,
    app,
    admin,
    guest,
  }) => {
    await page.setViewportSize({ width: isSpace ? 390 : 1280, height: 900 });
    const roomName = `Join request ${String(Date.now())}`;
    const roomId = await admin.createRoom({ name: roomName, isSpace });
    await admin.sendStateEvent(roomId, 'm.room.join_rules', '', { join_rule: 'knock' });
    await guest.request('POST', `client/v3/knock/${encodeURIComponent(roomId)}`, {
      reason: 'Let me in',
    });

    await app.openInbox();
    const inbox = page.getByRole('main');
    await inbox.getByRole('tab', { name: 'Requests', exact: true }).click();
    const row = inbox.getByRole('listitem').filter({ hasText: roomName });
    await expect(row).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
    await expect(inbox).toHaveJSProperty(
      'scrollWidth',
      await inbox.evaluate((node) => node.clientWidth)
    );
    await row.getByRole('button', { name: approve ? 'Approve' : 'Deny' }).click();
    await expect(row).toHaveCount(0);
    await expect
      .poll(async () => {
        const content = await admin.request<{ membership: string }>(
          'GET',
          `client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(guest.userId)}`
        );
        return content.membership;
      })
      .toBe(approve ? 'invite' : 'leave');
  });
}

test.describe('on a pristine account', () => {
  test.use({ storageState: SIGNED_OUT });

  test('filters notifications, and says so when nothing matches', async ({
    page,
    app,
    homeserver,
    freshLogin,
    guest,
  }) => {
    const admin = await freshLogin();
    const roomName = `Filtered ${String(Date.now())}`;
    const third = await registerUser(
      homeserver.baseUrl,
      `third-${String(Date.now())}`,
      LOGIN_PASSWORD
    );
    const roomId = await guest.createRoom({
      name: roomName,
      invite: [admin.userId, third.userId],
    });
    await admin.join(roomId);
    await new MatrixAdmin(homeserver.baseUrl, third.accessToken, third.userId).join(roomId);
    await guest.sendMessage(roomId, `${admin.userId}: over here`, {
      'm.mentions': { user_ids: [admin.userId] },
    });

    await app.openInbox();
    const inbox = page.getByRole('main');
    const row = inbox.getByRole('listitem').filter({ hasText: roomName });
    await expect(row).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });

    await inbox.getByRole('button', { name: 'Mentions' }).click();
    await expect(page).toHaveURL(/\?filter=mentions$/);
    await expect(row).toBeVisible();

    await inbox.getByRole('button', { name: 'DMs' }).click();
    await expect(inbox.getByRole('paragraph').filter({ hasText: 'No unread DMs.' })).toBeVisible();
  });

  test('badges the inbox with what is waiting', async ({ page, app, freshLogin, guest }) => {
    test.setTimeout(120_000);
    const account = await freshLogin();

    const mentioned = await guest.createRoom({
      name: `Badge mention ${String(Date.now())}`,
      invite: [account.userId],
    });
    await account.join(mentioned);
    await guest.sendMessage(mentioned, `${account.userId}: ping`, {
      'm.mentions': { user_ids: [account.userId] },
    });
    await guest.createRoom({
      name: `Badge invite ${String(Date.now())}`,
      invite: [account.userId],
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await app.openRooms();

    await expect(page.getByRole('link', { name: 'Inbox, 2 waiting' }).first()).toBeVisible({
      timeout: COLD_BOOT_TIMEOUT,
    });
    const rooms = page.locator('a[href="/rooms"]').first();
    await expect(rooms.locator('.unread-badge-count [aria-hidden="true"]')).toHaveText('1');
    await expect(rooms).toHaveAccessibleDescription('1 mention');
  });
});
