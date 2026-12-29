import type { Page } from '@playwright/test';

import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import { FORUM_ROOM_TYPE, FORUM_TITLE } from './fixtures/threads';

test.use({ viewport: { width: 1280, height: 900 } });

async function openForum(
  page: Page,
  admin: MatrixAdmin
): Promise<{ roomId: string; main: ReturnType<Page['locator']> }> {
  const roomId = await admin.createRoom({
    name: `Forum compose ${String(Date.now())}`,
    roomType: FORUM_ROOM_TYPE,
  });
  await page.goto(`/rooms/${encodeURIComponent(roomId)}`);
  const main = page.locator('.forum-main');
  await expect(main.getByRole('button', { name: en.forum.newThread }).first()).toBeVisible({
    timeout: 45_000,
  });
  return { roomId, main };
}

async function messages(admin: MatrixAdmin, roomId: string) {
  const { chunk } = await admin.request<{
    chunk: { type: string; content: Record<string, unknown> }[];
  }>('GET', `client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`);
  return chunk.filter(({ type }) => type === 'm.room.message').map(({ content }) => content);
}

test('a new thread is composed on demand and sent with its title', async ({ page, admin }) => {
  const { roomId, main } = await openForum(page, admin);
  const editor = main.locator('[contenteditable="true"]');
  const title = main.getByRole('textbox', { name: en.forum.titleLabel });
  await expect(editor).toHaveCount(0);

  await main.getByRole('button', { name: en.forum.newThread }).first().click();
  await expect(title).toBeFocused();
  await title.fill('Release plans');
  await editor.first().fill('Shall we ship on the 12th?');
  await main.getByRole('button', { name: en.timeline.sendMessage, exact: true }).click();

  await expect(editor).toHaveCount(0);
  const thread = page.getByRole('region', { name: en.timeline.thread, exact: true });
  await expect(thread.getByRole('heading', { name: 'Release plans' })).toBeVisible();
  await expect(thread.getByText('Shall we ship on the 12th?')).toBeVisible();
  await expect
    .poll(async () => {
      const sent = (await messages(admin, roomId)).at(0);
      return sent && { body: sent.body, title: sent[FORUM_TITLE], relates: sent['m.relates_to'] };
    })
    .toEqual({ body: 'Shall we ship on the 12th?', title: 'Release plans', relates: undefined });

  await thread.getByRole('button', { name: en.forum.backToForum, exact: true }).click();
  await main.getByRole('button', { name: en.forum.newThread }).first().click();
  await expect(title).toHaveValue('');
  await expect(editor.first()).toBeEmpty();
});
