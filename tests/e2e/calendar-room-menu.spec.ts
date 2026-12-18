import type { Page } from '@playwright/test';

import { expect, GUEST_DISPLAY_NAME, test } from './fixtures/test';
import type { MatrixAdmin, RoomOptions } from './fixtures/matrix';

const CALENDAR_ROOM_TYPE = 'chat.commet.calendar';

async function openCalendar(page: Page, roomId: string): Promise<void> {
  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);
  await expect(page.getByRole('main', { name: 'Calendar' })).toBeVisible({ timeout: 45_000 });
}

function calendarRoom(owner: MatrixAdmin, label: string, options: RoomOptions = {}) {
  return owner.createRoom({
    name: `${label} ${String(Date.now())}`,
    roomType: CALENDAR_ROOM_TYPE,
    ...options,
  });
}

test('touch: calendar room settings and members open from the header', async ({
  page,
  admin,
  guest,
}) => {
  const roomId = await calendarRoom(admin, 'Calendar menu', { invite: [guest.userId] });
  await guest.join(roomId);
  await openCalendar(page, roomId);
  await expect(page.getByRole('button', { name: 'New event', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'More options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Jump to time' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Members', exact: true }).click();
  const settings = page.locator('.dialog-content-settings');
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('searchbox', { name: /Search members/ })).toBeVisible();
  await expect(settings.getByText(GUEST_DISPLAY_NAME, { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Close room settings' }).click();
  await expect(settings).toBeHidden();

  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('button', { name: 'General', exact: true })).toBeVisible();
});

test('touch: calendar room options open the existing room dialogs', async ({ page, admin }) => {
  await openCalendar(page, await calendarRoom(admin, 'Calendar dialogs'));

  for (const [item, label, close] of [
    ['Invite', 'Invite', 'Close'],
    ['Report room', 'Report room', 'Cancel'],
    ['Leave room', 'Leave', 'Cancel'],
  ]) {
    await page.getByRole('button', { name: 'More options' }).click();
    await page.getByRole('menuitem', { name: item, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: close, exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  await page.getByRole('button', { name: 'New event', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'New event', exact: true })).toBeVisible();
});

test('touch: a read-only calendar still offers settings and members', async ({
  page,
  admin,
  guest,
}) => {
  const roomId = await calendarRoom(guest, 'Calendar read-only', {
    invite: [admin.userId],
    powerLevels: { events_default: 50, invite: 50 },
  });
  await admin.join(roomId);
  await openCalendar(page, roomId);
  await expect(page.getByRole('button', { name: 'New event', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'More options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Invite', exact: true })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Members', exact: true })).toBeEnabled();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await expect(page.locator('.dialog-content-settings')).toBeVisible();
});
