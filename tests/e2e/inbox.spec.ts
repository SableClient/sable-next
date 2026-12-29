import { expect, test, GUEST_DISPLAY_NAME } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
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
