import type { Page } from '@playwright/test';
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, GUEST_DISPLAY_NAME, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

async function openGuestProfile(page: Page, admin: MatrixAdmin, guest: MatrixAdmin): Promise<void> {
  await guest.request(
    'PUT',
    `client/v3/profile/${encodeURIComponent(guest.userId)}/org.matrix.msc4426.status`,
    {
      'org.matrix.msc4426.status': {
        text: 'A long status that needs scrolling to read in full. '.repeat(30),
        emoji: '💭',
      },
    }
  );
  const roomId = await admin.createRoom({
    name: `Profile ${String(Date.now())}`,
    invite: [guest.userId],
  });
  await guest.join(roomId);
  await guest.sendMessage(roomId, 'Hello from the guest');
  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);
  await page
    .getByRole('button', { name: `Open ${GUEST_DISPLAY_NAME}’s profile` })
    .last()
    .click();
}

test('a hovered status leaves the message action clickable', async ({
  page,
  freshLogin,
  guest,
}) => {
  const admin = await freshLogin();
  await openGuestProfile(page, admin, guest);
  await page.locator('.profile-card-user-id').focus();
  await page.locator('.profile-card-status').hover();
  await page.getByRole('button', { name: 'Start DM', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start chat' }).click();
  await expect(page.locator('.profile-card')).toBeHidden({ timeout: 30_000 });
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 412, height: 915 } });

  test('mobile: opening a chat from the profile sheet lands on the direct message', async ({
    page,
    freshLogin,
    guest,
  }) => {
    const admin = await freshLogin();
    const directId = await admin.createRoom({
      name: `Direct ${String(Date.now())}`,
      invite: [guest.userId],
    });
    await guest.join(directId);
    await admin.request(
      'PUT',
      `client/v3/user/${encodeURIComponent(admin.userId)}/account_data/m.direct`,
      { [guest.userId]: [directId] }
    );
    await openGuestProfile(page, admin, guest);
    await page.getByRole('dialog').getByRole('button', { name: 'Open chat' }).click();
    await expect(page).toHaveURL(new RegExp(`/direct/${encodeURIComponent(directId)}$`), {
      timeout: 30_000,
    });
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
