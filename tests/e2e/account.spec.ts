import { expect, test } from './fixtures/test';
import { AccountSettings } from './pages/AccountSettings';

test.beforeEach(async ({ page, app }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await app.openRooms();
});

test('saves a display name onto the account', async ({ admin, page }) => {
  const account = new AccountSettings(page);
  await account.open();

  const name = `Updated ${String(Date.now())}`;
  await account.displayName.fill(name);
  await account.save.click();
  await expect(page.getByText('Profile saved')).toBeVisible();

  await expect.poll(() => admin.profile().then((profile) => profile.displayname)).toBe(name);
});
