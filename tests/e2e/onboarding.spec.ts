import { registerUser } from './fixtures/continuwuity';
import { LOGIN_PASSWORD } from './fixtures/loginAccount';
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { FakeCoreDriver } from './pages/FakeCoreDriver';

test.use({ storageState: SIGNED_OUT });

test('a new account walks setup through to done', async ({ auth, page, homeserver }) => {
  test.setTimeout(120_000);
  const username = `setup-${String(Date.now())}`;
  await registerUser(homeserver.baseUrl, username, LOGIN_PASSWORD);
  await page.setViewportSize({ width: 1280, height: 800 });
  await auth.open(homeserver.baseUrl);
  await auth.revealPasswordLogin();
  await auth.signInWithPassword(username, LOGIN_PASSWORD);

  const card = auth.setupCard;
  await expect(page).toHaveURL(/\/setup\/recovery$/, { timeout: 30_000 });
  await card.getByRole('button', { name: 'Create recovery key' }).click();
  await expect(card.getByRole('textbox', { name: 'Recovery key' })).not.toHaveValue('');
  const keep = card.getByRole('button', { name: 'Continue' });
  await expect(keep).toBeDisabled();
  await card.getByRole('checkbox', { name: 'I’ve written it down' }).check();
  await keep.click();

  await expect(page).toHaveURL(/\/setup\/notifications$/);
  await page.reload();
  await expect(page).toHaveURL(/\/setup\/notifications$/);
  const allMessages = card.getByRole('radio', { name: /All messages/ });
  const mentions = card.getByRole('radio', { name: /Mentions/ });
  await mentions.click();
  await expect(mentions).toHaveAttribute('aria-checked', 'true');
  await allMessages.click();
  await expect(allMessages).toHaveAttribute('aria-checked', 'true');
  await page.goBack();
  await expect(page).toHaveURL(/\/setup\/recovery$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/setup\/notifications$/);
  await card.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/setup\/sync$/);
  await expect(card).toContainText('encrypted once recovery is set up');
  await card.getByRole('button', { name: 'Turn on sync' }).click();

  await expect(page).toHaveURL(/\/setup\/done$/);
  await expect(card).toContainText('Recovery is set up');
  await expect(card).toContainText('Settings sync across devices');
  await expect(card).toContainText('Group chats: all messages');
  await card.getByRole('button', { name: 'Go to your chats' }).click();

  await expect(page).toHaveURL(/\/rooms$/);
  await page.reload();
  await expect(page).toHaveURL(/\/rooms$/);
});

test('a fresh unverified login walks setup through to done', async ({
  auth,
  page,
  installRoomCore,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installRoomCore('onboarding');
  const core = new FakeCoreDriver(page);
  await auth.open('https://example.test');
  await auth.signInWithPassword('e2e', 'password');

  const card = auth.setupCard;
  await expect(page).toHaveURL(/\/setup\/device$/, { timeout: 20_000 });
  await expect(card.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
  await card.getByRole('button', { name: 'Reset my digital identity' }).click();
  await card.getByRole('checkbox', { name: 'I understand this cannot be undone' }).check();
  await card.getByRole('button', { name: 'Reset my digital identity' }).click();

  await expect(page).toHaveURL(/\/setup\/recovery$/);
  await expect(card.getByRole('textbox', { name: 'Recovery key' })).toHaveValue('e2e-recovery-key');
  const keep = card.getByRole('button', { name: 'Continue' });
  await expect(keep).toBeDisabled();
  await card.getByRole('checkbox', { name: 'I’ve written it down' }).check();
  await keep.click();

  await expect(page).toHaveURL(/\/setup\/notifications$/);
  await page.reload();
  await expect(page).toHaveURL(/\/setup\/notifications$/);
  const allMessages = card.getByRole('radio', { name: /All messages/ });
  await expect(card.getByRole('radio', { name: /Mentions/ })).toHaveAttribute(
    'aria-checked',
    'true'
  );
  await allMessages.click();
  await expect(allMessages).toHaveAttribute('aria-checked', 'true');
  await page.goBack();
  await expect(page).toHaveURL(/\/setup\/recovery$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/setup\/notifications$/);
  await card.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/setup\/sync$/);
  await expect(card).toContainText('encrypted once recovery is set up');
  await card.getByRole('button', { name: 'Turn on sync' }).click();

  await expect(page).toHaveURL(/\/setup\/done$/);
  await expect(card).toContainText('Confirmed as yours');
  await expect(card).toContainText('Settings sync across devices');
  await expect(card).toContainText('Group chats: all messages');
  await card.getByRole('button', { name: 'Go to your chats' }).click();

  await expect(page).toHaveURL(/\/rooms$/);
  expect(await core.commands()).toEqual(
    expect.arrayContaining(['notifications.set_default_mode', 'account.set_data'])
  );
  const pending = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith('sable-setup:'))
  );
  expect(pending).toEqual([]);

  await page.reload();
  await expect(page).toHaveURL(/\/rooms$/);
});

test('About runs setup again on mobile', async ({ auth, page, freshLogin }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshLogin();
  await page.goto('/settings/about');
  await page.getByRole('button', { name: 'Run setup again' }).click();

  const card = auth.setupCard;
  await expect(page).toHaveURL(/\/setup\/recovery$/, { timeout: 20_000 });
  await card.getByRole('button', { name: 'Create recovery key' }).click();
  await card.getByRole('checkbox', { name: 'I’ve written it down' }).check();
  await card.getByRole('button', { name: 'Continue' }).click();
  const skip = page.locator('.setup-actions').getByRole('button', { name: 'Skip for now' });
  for (const [step, action] of [
    ['profile', skip],
    ['notifications', skip],
    ['appearance', card.getByRole('button', { name: 'Continue' })],
    ['layout', card.getByRole('button', { name: 'Continue' })],
    ['sync', skip],
    ['done', card.getByRole('button', { name: 'Go to your chats' })],
  ] as const) {
    await expect(page).toHaveURL(new RegExp(`/setup/${step}$`), { timeout: 20_000 });
    if (step === 'appearance') {
      await card.getByRole('button', { name: 'Browse more themes' }).click();
      await expect(page.getByRole('dialog', { name: 'Theme catalogue' })).toBeVisible();
      await page.getByRole('button', { name: 'Close catalogue' }).click();
      await card.getByRole('radio', { name: 'Dark' }).click();
    }
    if (step === 'layout') {
      await card.getByRole('radio', { name: 'Compact', exact: true }).check();
      await card.getByRole('radio', { name: 'Expanded card' }).check();
    }
    await action.click();
  }

  await expect(page).toHaveURL(/\/rooms$/);
  const pending = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith('sable-setup:'))
  );
  expect(pending).toEqual([]);
});
