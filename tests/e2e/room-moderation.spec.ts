import type { MatrixAdmin } from './fixtures/matrix';
import { violations } from './fixtures/a11y';
import { expect, test } from './fixtures/test';
import type { Page } from '@playwright/test';

const PROTECTED_ROOMS = 'fi.mau.meowlnir.protected_rooms';
const WATCHED_LISTS = 'fi.mau.meowlnir.watched_lists';

test.use({ viewport: { width: 1280, height: 900 } });

async function openManagementRoom(page: Page, admin: MatrixAdmin): Promise<{ roomId: string }> {
  const stamp = String(Date.now());
  const spamList = await admin.createRoom({ name: `Spam list ${stamp}` });
  const localList = await admin.createRoom({ name: `Local list ${stamp}` });
  await admin.sendStateEvent(spamList, 'm.policy.rule.user', 'spammer', {
    entity: '@spammer:evil.example',
    recommendation: 'm.ban',
    reason: 'Advertising',
  });
  const roomId = await admin.createRoom({ name: `Moderation ${stamp}` });
  await admin.sendStateEvent(roomId, PROTECTED_ROOMS, '', {
    rooms: ['!second:example.test', '!elsewhere:example.test'],
    skip_acl: ['!elsewhere:example.test'],
    protections: { anti_flood: { limit: 10, per: 30 } },
  });
  await admin.sendStateEvent(roomId, WATCHED_LISTS, '', {
    lists: [
      { room_id: spamList, name: 'Community spam list', shortcode: 'spam' },
      { room_id: localList, shortcode: 'local', auto_unban: true },
    ],
  });
  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);
  await expect(page.locator('.timeline-viewport:not(.initial)')).toBeVisible({ timeout: 45_000 });
  return { roomId };
}

async function messageBodies(admin: MatrixAdmin, roomId: string): Promise<string[]> {
  const { chunk } = await admin.request<{
    chunk: { type: string; content: { body?: string } }[];
  }>('GET', `client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=20`);
  return chunk
    .filter(({ type }) => type === 'm.room.message')
    .map(({ content }) => content.body ?? '');
}

async function openModeration(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'More options' }).first().click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Moderation' }).click();
}

test('a Meowlnir management room is managed from its Moderation settings', async ({
  page,
  admin,
}) => {
  const { roomId } = await openManagementRoom(page, admin);
  await openModeration(page);

  const protections = page.getByRole('region', { name: 'Protections' });
  await expect(protections.getByRole('spinbutton', { name: 'Limit' })).toHaveValue('10');
  expect(await violations(page, { scope: '[role="dialog"]' })).toEqual([]);

  await protections.getByRole('switch', { name: 'Block media', exact: true }).click();
  await expect(
    protections.getByRole('switch', { name: 'Block media: Allow images' })
  ).toBeVisible();
  await expect
    .poll(() =>
      admin.request(
        'GET',
        `client/v3/rooms/${encodeURIComponent(roomId)}/state/${PROTECTED_ROOMS}/`
      )
    )
    .toMatchObject({ protections: { anti_flood: { limit: 10, per: 30 }, no_media: {} } });
});

test('a ban list shows its rules and sends new ones to Meowlnir', async ({ page, admin }) => {
  const { roomId } = await openManagementRoom(page, admin);
  await openModeration(page);
  await page.getByRole('button', { name: 'Rules and options for Community spam list' }).click();

  const lists = page.getByRole('region', { name: 'Ban lists' });
  await expect(lists.getByText('@spammer:evil.example')).toBeVisible();
  expect(await violations(page, { scope: '[role="dialog"]' })).toEqual([]);

  await lists.getByRole('textbox', { name: 'User, room or server' }).fill('@raider:evil.example');
  await lists.getByRole('textbox', { name: 'Reason' }).fill('raid');
  await lists.getByRole('button', { name: 'Add rule' }).click();

  await expect
    .poll(() => messageBodies(admin, roomId))
    .toContain('!ban spam @raider:evil.example raid');
});

test('a moderator bans a message sender through Meowlnir from a protected room', async ({
  page,
  admin,
  guest,
}) => {
  const stamp = String(Date.now());
  const spamList = await admin.createRoom({ name: `Spam list ${stamp}` });
  const roomId = await admin.createRoom({ name: `Protected ${stamp}`, invite: [guest.userId] });
  await guest.join(roomId);
  await admin.sendStateEvent(roomId, PROTECTED_ROOMS, '', { rooms: [roomId], skip_acl: [] });
  await admin.sendStateEvent(roomId, WATCHED_LISTS, '', {
    lists: [{ room_id: spamList, name: 'Community spam list', shortcode: 'spam' }],
  });
  await guest.sendMessage(roomId, 'Buy cheap watches');
  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);

  const message = page.locator('article.message').filter({ hasText: 'Buy cheap watches' });
  await expect(async () => {
    await message.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Ban sender with Meowlnir' })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass();
  await page.getByRole('menuitem', { name: 'Ban sender with Meowlnir' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ban with Meowlnir' });
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('spam');
  expect(await violations(page, { scope: '[role="dialog"]' })).toEqual([]);
  await dialog.getByRole('button', { name: 'Ban with Meowlnir' }).click();

  await expect.poll(() => messageBodies(admin, roomId)).toContain(`!ban spam ${guest.userId} spam`);
});
