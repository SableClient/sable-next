import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.use({ viewport: { width: 1280, height: 900 } });

async function roomWithMessage(creator: MatrixAdmin, name: string): Promise<string> {
  const roomId = await creator.createRoom({ name });
  await creator.sendMessage(roomId, `${name} opened`);
  return roomId;
}

test('opening a room with Enter focuses its message field', async ({ app, page, admin }) => {
  const first = `Enter first ${String(Date.now())}`;
  const second = `Enter second ${String(Date.now())}`;
  await roomWithMessage(admin, first);
  const secondId = await roomWithMessage(admin, second);
  await app.openRooms();
  const room = app.roomLink(first);
  await expect(room).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
  await room.focus();
  await room.press('Enter');

  await expect(app.composer).toBeFocused();
  await page.keyboard.type('Hello');
  await expect(app.composer).toHaveText('Hello');

  await app.roomLink(second).click();
  await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(secondId)}$`));
  await expect(app.composer).toHaveText('');
  await app.roomLink(first).click();
  await expect(app.composer).toBeFocused();
  await expect(app.composer).toHaveText('Hello');
});

test.describe('as a new account', () => {
  test.use({ storageState: SIGNED_OUT });

  test('Alt+Shift+Up and Down switch unread rooms from the message field', async ({
    app,
    page,
    guest,
    freshLogin,
  }) => {
    test.setTimeout(120_000);
    const account = await freshLogin();
    const read = 'Switch read';
    const unread = 'Switch unread';
    const readId = await guest.createRoom({ name: read, invite: [account.userId] });
    const unreadId = await guest.createRoom({ name: unread, invite: [account.userId] });
    await account.join(readId);
    await account.join(unreadId);
    await guest.sendMessage(readId, 'First hello');
    await guest.sendMessage(unreadId, 'Second hello');

    await app.openRooms();
    await app.roomLink(read).click();
    await expect(app.composer).toBeFocused();

    await page.keyboard.press('Alt+Shift+ArrowDown');
    await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(unreadId)}$`));
    await expect(app.roomHeading(unread)).toBeVisible();
    await expect(app.composer).toBeFocused();

    await guest.sendMessage(readId, 'Another hello');
    await expect(app.roomLink(read).getByRole('img', { name: /unread message/ })).toBeVisible();
    await page.keyboard.press('Alt+Shift+T');
    await expect(app.composer).not.toBeFocused();
    await page.keyboard.press('Alt+Shift+ArrowUp');
    await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(readId)}$`));
    await expect(app.composer).toBeFocused();
  });

  test('Alt+Up and Down stay in Home and focus the next available message field', async ({
    app,
    page,
    freshLogin,
  }) => {
    test.setTimeout(120_000);
    const account = await freshLogin();
    const first = 'Home first';
    const second = 'Home second';
    const firstId = await roomWithMessage(account, first);
    const secondId = await roomWithMessage(account, second);
    await page.goto('/settings/sidebar');
    await page.getByRole('switch', { name: en.settings.showHome, exact: true }).click();
    await expect(
      page.getByRole('switch', { name: en.settings.showHome, exact: true })
    ).toBeChecked();

    await page.goto(`/home/${encodeURIComponent(firstId)}`);
    await expect(page).toHaveURL(new RegExp(`/home/${encodeURIComponent(firstId)}$`));
    await expect(app.composer).toBeVisible({ timeout: COLD_BOOT_TIMEOUT });
    await expect(app.composer).not.toBeFocused();

    await page.keyboard.press('Alt+ArrowDown');
    await expect(page).toHaveURL(new RegExp(`/home/${encodeURIComponent(secondId)}$`));
    await expect(app.composer).toBeFocused();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page).toHaveURL(new RegExp(`/home/${encodeURIComponent(firstId)}$`));
    await expect(app.composer).toBeFocused();
    await page.keyboard.type('Hello from the shortcut');
    await expect(app.composer).toHaveText('Hello from the shortcut');
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('opening a room leaves the message field unfocused', async ({ app, admin }) => {
    const name = `Mobile open ${String(Date.now())}`;
    await roomWithMessage(admin, name);
    await app.openRooms();
    await app.openRoomFromList(name);

    await expect(app.composer).toBeVisible();
    await expect(app.composer).not.toBeFocused();
  });
});
