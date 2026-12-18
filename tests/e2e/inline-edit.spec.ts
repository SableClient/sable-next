import type { Page } from '@playwright/test';

import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import type { AppShell } from './pages/AppShell';
import type { RoomTimeline } from './pages/RoomTimeline';

test.use({ viewport: { width: 1100, height: 700 } });

async function openOwnMessage(
  page: Page,
  app: AppShell,
  admin: MatrixAdmin,
  inlineEditing: boolean
): Promise<{ roomId: string; eventId: string }> {
  await page.goto('/settings/composer');
  const toggle = page.getByRole('switch', { name: 'Edit messages in the timeline' });
  if ((await toggle.isChecked()) !== inlineEditing) await toggle.click();
  await expect(toggle).toBeChecked({ checked: inlineEditing });
  const roomId = await admin.createRoom({ name: `Inline edit ${String(Date.now())}` });
  const eventId = await admin.sendMessage(roomId, 'hello world');
  await app.openRoom(roomId);
  return { roomId, eventId };
}

function inlineEditor(timeline: RoomTimeline) {
  return timeline.container.getByRole('combobox', { name: 'Editing' });
}

test('an own message is edited where it appears, and saved with Enter', async ({
  page,
  app,
  admin,
  timeline,
}) => {
  const { roomId, eventId } = await openOwnMessage(page, app, admin, true);
  await expect(timeline.message('hello world')).toBeVisible();
  await app.composer.focus();
  await page.keyboard.press('ArrowUp');

  const editor = inlineEditor(timeline);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('hello world');
  await expect(app.composer).toHaveText('');

  await page.keyboard.press('End');
  await page.keyboard.type(' again');
  await page.keyboard.press('Enter');

  await expect(editor).toBeHidden();
  await expect(timeline.message('hello world again')).toBeVisible();
  await expect.poll(() => admin.editBodies(roomId, eventId)).toEqual(['hello world again']);
});

test('Escape leaves the message as it was', async ({ page, app, admin, timeline }) => {
  const { roomId, eventId } = await openOwnMessage(page, app, admin, true);
  await expect(timeline.message('hello world')).toBeVisible();
  await app.composer.focus();
  await page.keyboard.press('ArrowUp');
  const editor = inlineEditor(timeline);
  await expect(editor).toBeFocused();

  await page.keyboard.type(' discarded');
  await page.keyboard.press('Escape');

  await expect(editor).toBeHidden();
  await expect(timeline.message('hello world')).toBeVisible();
  await expect(timeline.itemByEventId(eventId)).not.toContainText('discarded');
  expect(await admin.editBodies(roomId, eventId)).toEqual([]);
});

test('the composer takes over again when inline editing is off', async ({
  page,
  app,
  admin,
  timeline,
}) => {
  await openOwnMessage(page, app, admin, false);
  await expect(timeline.message('hello world')).toBeVisible();
  await app.composer.focus();
  await page.keyboard.press('ArrowUp');

  await expect(app.composer).toContainText('hello world');
  await expect(inlineEditor(timeline)).toBeHidden();
});
