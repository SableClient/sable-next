import { expect, test, SIGNED_OUT } from './fixtures/test';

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
