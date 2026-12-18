import type { Page } from '@playwright/test';

import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';

const FORUM_ROOM_TYPE = 'pl.chrome.forum';
const FORUM_TITLE = 'moe.sable.forum.title';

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

test('editing a thread opens the composer with its title and body', async ({ page, admin }) => {
  const { roomId, main } = await openForum(page, admin);
  const eventId = await admin.sendMessage(roomId, 'Original body', {
    [FORUM_TITLE]: 'Original title',
  });
  const card = main.getByRole('article').filter({ hasText: 'Original title' });
  await expect(card).toBeVisible();

  await card.hover();
  await card.getByRole('button', { name: en.timeline.moreActions }).click();
  await page.getByRole('menuitem', { name: en.timeline.editMessage }).click();

  const title = main.getByRole('textbox', { name: en.forum.titleLabel });
  const editor = main.locator('[contenteditable="true"]').first();
  await expect(title).toHaveValue('Original title');
  await expect(editor).toHaveText('Original body');

  await title.fill('Better title');
  await editor.press('Enter');
  await expect(main.locator('[contenteditable="true"]')).toHaveCount(0);

  await expect
    .poll(async () =>
      (await admin.editContents(roomId, eventId)).map((edit) => ({
        body: (edit['m.new_content'] as { body?: string }).body,
        title: (edit['m.new_content'] as Record<string, unknown>)[FORUM_TITLE],
      }))
    )
    .toEqual([{ body: 'Original body', title: 'Better title' }]);

  await page.reload();
  await expect(main.getByRole('article').filter({ hasText: 'Better title' })).toBeVisible({
    timeout: 45_000,
  });
  await expect(main.getByRole('article').filter({ hasText: 'Original title' })).toHaveCount(0);
});

test('the search bar filters threads and starts one from what was typed', async ({
  page,
  admin,
}) => {
  const { roomId, main } = await openForum(page, admin);
  await admin.sendMessage(roomId, 'About the release', { [FORUM_TITLE]: 'Release plans' });
  await admin.sendMessage(roomId, 'The sidebar flickers');
  const threads = main.getByRole('list', { name: en.forum.threads });
  await expect(threads).toContainText('Release plans');
  await expect(threads).toContainText('The sidebar flickers');

  const search = main.getByRole('searchbox');
  await search.fill('flick');
  await expect(threads.getByRole('listitem')).toHaveCount(1);
  await expect(threads).toContainText('The sidebar flickers');

  await search.press('Enter');
  await expect(search).toHaveValue('flick');
  await expect(main.locator('[contenteditable="true"]')).toHaveCount(0);

  await search.fill('Holiday rota');
  await expect(main.getByText(en.forum.noMatches)).toBeVisible();
  await search.press('Enter');
  await expect(main.getByRole('textbox', { name: en.forum.titleLabel })).toHaveValue(
    'Holiday rota'
  );
  await expect(threads).toContainText('Release plans');
  await expect(threads).toContainText('The sidebar flickers');
});

test('the gallery view is remembered', async ({ page, admin }) => {
  const { main } = await openForum(page, admin);
  await main.getByRole('button', { name: en.forum.viewGallery }).click();
  await expect(main.getByRole('button', { name: en.forum.viewList })).toBeVisible();

  await page.reload();
  await expect(main.getByRole('button', { name: en.forum.viewList })).toBeVisible({
    timeout: 45_000,
  });
});
