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
  await page
    .getByRole('dialog', { name: /^Start a DM with/ })
    .getByRole('button', { name: 'Start DM' })
    .click();
  await expect(page.locator('.profile-card')).toBeHidden({ timeout: 30_000 });
});
