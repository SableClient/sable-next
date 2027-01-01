import type { Locator, Page } from '@playwright/test';

import en from '../../src/locales/en.json' with { type: 'json' };
import { recordAnnouncements, tabTo } from './fixtures/a11y';
import { expect, test, SIGNED_OUT } from './fixtures/test';

const SEND = /PUT \/_matrix\/client\/v3\/rooms\/[^ ]*\/send\//;

function article(page: Page, body: string): Locator {
  return page.getByRole('feed').getByRole('article').filter({ hasText: body });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

test('a conversation can be read, answered and reacted to with only the keyboard', async ({
  app,
  page,
  admin,
  guest,
}) => {
  const name = `Keyboard ${String(Date.now())}`;
  const roomId = await admin.createRoom({ name, invite: [guest.userId] });
  await guest.join(roomId);
  await guest.sendMessage(roomId, 'Can you read this?');
  await app.openRooms();
  await expect(app.roomLink(name)).toBeVisible({ timeout: 30_000 });

  await page.keyboard.press('Alt+Shift+R');
  await expect(async () => {
    await page.keyboard.press('ArrowDown');
    await expect(app.roomLink(name)).toBeFocused({ timeout: 200 });
  }).toPass();
  await page.keyboard.press('Enter');
  const question = article(page, 'Can you read this?').first();
  await expect(question).toBeVisible({ timeout: 30_000 });

  await page.keyboard.press('Alt+Shift+T');
  await expect(question).toBeFocused();

  await page.keyboard.press('Enter');
  await tabTo(page, question.getByRole('button', { name: en.timeline.reply, exact: true }));
  await page.keyboard.press('Enter');
  await expect(app.composer).toBeFocused();
  await page.keyboard.type('Yes, loud and clear');
  await page.keyboard.press('Enter');
  await expect(article(page, 'Yes, loud and clear')).toBeVisible();
  await expect(app.composer).toBeFocused();

  await page.keyboard.press('Alt+Shift+T');
  await expect(question).toBeFocused();
  await page.keyboard.press('Enter');
  await tabTo(page, question.getByRole('button', { name: en.timeline.addReaction, exact: true }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('searchbox', { name: en.composer.searchPacks })).toBeFocused();
  await page.keyboard.type('rocket');
  await expect(page.getByRole('gridcell', { name: 'rocket', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(question.getByRole('button', { name: /🚀/, pressed: true })).toBeVisible();
});

test('closing a message menu or its delete dialog returns focus to the message', async ({
  app,
  page,
  admin,
  scratchRoom,
}) => {
  await admin.sendMessage(scratchRoom.roomId, 'Still here');
  await app.openRoom(scratchRoom.roomId);
  const message = article(page, 'Still here');
  await expect(message).toBeVisible();
  await page.keyboard.press('Alt+Shift+T');
  await expect(message).toBeFocused();

  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(message).toBeFocused();

  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.locator('[role=menu] :focus')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: en.timeline.deleteMessage })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(message).toBeFocused();
});

test('picking an emoji from the board returns to the text being written', async ({
  app,
  page,
  scratchRoom,
}) => {
  await app.openRoom(scratchRoom.roomId);
  await app.composer.focus();
  await page.keyboard.type('Launch ');
  await tabTo(page, page.getByRole('button', { name: en.composer.emotesAndStickers }));
  await page.keyboard.press('Enter');
  await expect(page.locator('.board :focus')).toHaveCount(1);
  await page.keyboard.type('rocket');
  await expect(page.getByRole('gridcell', { name: 'rocket', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');

  await expect(app.composer).toBeFocused();
  await page.keyboard.type(' day');
  await expect(app.composer).toHaveText('Launch 🚀 day');
});

test('a message from someone else is announced once, with its sender', async ({
  app,
  page,
  admin,
  guest,
}) => {
  const announcements = await recordAnnouncements(page);
  const roomId = await admin.createRoom({
    name: `Announce ${String(Date.now())}`,
    invite: [guest.userId],
  });
  await guest.join(roomId);
  await guest.sendMessage(roomId, 'Before opening');
  await app.openRoom(roomId);
  await expect(article(page, 'Before opening')).toBeVisible();

  await guest.sendMessage(roomId, 'Dinner is ready');
  await expect(article(page, 'Dinner is ready')).toBeVisible();
  const heard = async () =>
    (await announcements()).filter((text) => text.includes('Dinner is ready'));
  await expect.poll(heard).toEqual(['Ada: Dinner is ready']);

  await guest.sendMessage(roomId, 'Come down');
  await expect
    .poll(async () => (await announcements()).filter((text) => text.includes('Come down')))
    .toEqual(['Ada: Come down']);
  expect(await heard()).toHaveLength(1);
});

test.describe('on a server that refuses the message', () => {
  test.use({ storageState: SIGNED_OUT });

  test('a failed send is announced and can be retried from the keyboard', async ({
    app,
    page,
    homeserverProxy,
    proxiedLogin,
  }) => {
    const announcements = await recordAnnouncements(page);
    const account = await proxiedLogin();
    const roomId = await account.createRoom({ name: `Refused ${String(Date.now())}` });
    await account.sendMessage(roomId, 'Welcome');
    await app.openRoom(roomId);
    await expect(article(page, 'Welcome')).toBeVisible({ timeout: 20_000 });

    homeserverProxy.fail(SEND, 403, {
      body: { errcode: 'M_FORBIDDEN', error: 'Not allowed right now' },
    });
    await app.composer.focus();
    await page.keyboard.type('Please go through');
    await page.keyboard.press('Enter');
    const message = article(page, 'Please go through');
    await expect(message.getByText(en.timeline.sendFailed)).toBeVisible();
    await expect
      .poll(async () =>
        (await announcements()).filter((text) => text.includes(en.timeline.sendFailed))
      )
      .toHaveLength(1);

    await page.keyboard.press('Alt+Shift+T');
    await page.keyboard.press('End');
    await expect(message).toBeFocused();
    await page.keyboard.press('Enter');
    await tabTo(page, message.getByRole('button', { name: en.common.retry }));
    await page.keyboard.press('Enter');
    await expect(message.getByText(en.timeline.sendFailed)).toBeHidden();
    await expect(message).toBeFocused();
    expect(
      (await announcements()).filter((text) => text.includes(en.timeline.sendFailed))
    ).toHaveLength(1);
  });
});
