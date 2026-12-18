import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { LOGIN_PASSWORD } from './fixtures/loginAccount';
import { AppShell, COLD_BOOT_TIMEOUT } from './pages/AppShell';
import { AuthFlow } from './pages/AuthFlow';

test.use({ storageState: SIGNED_OUT });

test('signing out reaches the sign-in page without a render failure', async ({
  page,
  app,
  freshLogin,
}) => {
  const account = await freshLogin();
  const unhandled: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('unhandled error')) {
      unhandled.push(message.text());
    }
  });
  const roomId = await account.createRoom({ name: `Logout room ${String(Date.now())}` });
  await account.sendMessage(roomId, 'Before logging out');
  await app.openRoom(roomId);

  const devices = () =>
    account
      .request<{ devices: unknown[] }>('GET', 'client/v3/devices')
      .then((response) => response.devices.length);
  const signedIn = await devices();

  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Log out' }).click();
  await page
    .getByRole('dialog', { name: 'Log out', exact: true })
    .getByRole('button', { name: 'Log out' })
    .click();

  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
  await expect(page.getByRole('combobox', { name: 'Account provider' })).toBeVisible();
  await expect.poll(devices).toBe(signedIn - 1);
  expect(unhandled).toEqual([]);
});

test('dismissing the unverified-session warning leaves Settings open', async ({
  browser,
  baseURL,
  homeserver,
  freshLogin,
}) => {
  const account = await freshLogin();
  const username = account.userId.slice(1).split(':')[0];
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
  try {
    const page = await context.newPage();
    const auth = new AuthFlow(page);
    const app = new AppShell(page);
    await auth.open(homeserver.baseUrl);
    await expect(auth.moreMethodsButton).toBeVisible({ timeout: 60_000 });
    await auth.revealPasswordLogin();
    await auth.signInWithPassword(username, LOGIN_PASSWORD);
    await auth.finishSetup();
    const roomId = await account.createRoom({ name: `Logout room ${String(Date.now())}` });
    await account.sendStateEvent(roomId, 'm.room.encryption', '', {
      algorithm: 'm.megolm.v1.aes-sha2',
    });
    await app.openRoom(roomId);
    await app.quickTools.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible({
      timeout: COLD_BOOT_TIMEOUT,
    });

    await page.getByRole('button', { name: 'Log out' }).click();
    const warning = page.getByRole('dialog', { name: en.settings.logoutWarning.title });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText(en.settings.logoutWarning.unverified);

    await warning.getByRole('button', { name: 'Cancel' }).click();

    await expect(warning).toBeHidden();
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  } finally {
    await context.close();
  }
});
