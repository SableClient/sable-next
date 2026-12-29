import { violations } from './fixtures/a11y';
import { LOGIN_PASSWORD, LOGIN_USERNAME } from './fixtures/loginAccount';
import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

test('setup exposes only the current step and has no violations', async ({
  auth,
  homeserver,
  page,
}) => {
  await auth.open(homeserver.baseUrl);
  await auth.revealPasswordLogin();
  await auth.signInWithPassword(LOGIN_USERNAME, LOGIN_PASSWORD);
  await expect(page).toHaveURL(/\/setup\/[a-z]+$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await expect(page.locator('.auth-card.muted').getByRole('button')).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
});
