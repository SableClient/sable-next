import type { Locator } from '@playwright/test';
import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test } from './fixtures/test';
import { chooseThreadPresentation, threadRegion, threadRelation } from './fixtures/threads';

test.use({ viewport: { width: 1400, height: 900 } });

type RoomEvent = { event_id: string; type: string; content: Record<string, unknown> };

test('thread panel actions target the thread', async ({ app, page, admin, guest }) => {
  const roomId = await admin.createRoom({
    name: `Thread actions ${String(Date.now())}`,
    invite: [guest.userId],
  });
  await guest.join(roomId);
  const rootId = await admin.sendMessage(roomId, 'Original discussion');
  const replyId = await guest.sendMessage(roomId, 'Reply from Alice', threadRelation(rootId));
  const ownId = await admin.sendMessage(roomId, 'My earlier reply', threadRelation(rootId));
  const history = async (): Promise<RoomEvent[]> =>
    (
      await admin.request<{ chunk: RoomEvent[] }>(
        'GET',
        `client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`
      )
    ).chunk;

  await chooseThreadPresentation(page, en.settings.threadPresentationPanel);
  try {
    await app.openRoom(roomId);
    const parent = page.locator('.room-view > .timeline');
    await parent.getByRole('button', { name: /\d+ repl/ }).click();
    const thread = threadRegion(page);
    await expect(thread).toBeVisible();
    const reply = thread.locator(`[data-event-id="${replyId}"] .message`);
    const own = thread.locator(`[data-event-id="${ownId}"] .message`);
    await expect(reply).toBeVisible();
    await expect(own).toBeVisible();

    const editor = thread.locator('[contenteditable="true"]').first();
    const send = thread.getByRole('button', { name: en.timeline.sendMessage, exact: true });
    await editor.fill('New thread reply');
    await send.click();
    await expect(editor).toBeEmpty();
    await expect(thread.locator('.message').filter({ hasText: 'New thread reply' })).toBeVisible();
    await expect
      .poll(
        async () =>
          (await history()).find((event) => event.content.body === 'New thread reply')?.content
      )
      .toMatchObject({
        'm.relates_to': {
          rel_type: 'm.thread',
          event_id: rootId,
          is_falling_back: true,
          'm.in_reply_to': { event_id: ownId },
        },
      });

    const actions = page.getByRole('menu');
    async function openActions(message: Locator): Promise<void> {
      await message.click({ button: 'right' });
      await expect(actions).toBeVisible();
    }
    await openActions(reply);
    await actions.getByRole('menuitem', { name: en.timeline.reply, exact: true }).click();
    await editor.fill('Answer to Alice');
    await send.click();
    await expect(thread.locator('.message').filter({ hasText: 'Answer to Alice' })).toBeVisible();
    await expect
      .poll(
        async () =>
          (await history()).find((event) => event.content.body === 'Answer to Alice')?.content
      )
      .toMatchObject({
        'm.relates_to': {
          rel_type: 'm.thread',
          event_id: rootId,
          'm.in_reply_to': { event_id: replyId },
        },
      });

    await openActions(own);
    await actions.getByRole('menuitem', { name: en.timeline.editMessage, exact: true }).click();
    await expect(editor).toHaveText('My earlier reply');
    // The composer takes focus a frame after the edit loads, which would undo fill's selection.
    await expect(editor).toBeFocused();
    await editor.fill('Edited thread reply');
    await expect(editor).toHaveText('Edited thread reply');
    await editor.press('Enter');
    await expect.poll(() => admin.editBodies(roomId, ownId)).toEqual(['Edited thread reply']);
    await expect(
      thread.locator('.message').filter({ hasText: 'Edited thread reply' })
    ).toBeVisible();

    await openActions(reply);
    await expect(
      actions.getByRole('button', { name: en.timeline.addReaction, exact: true })
    ).toBeVisible();
    await expect(
      actions.getByRole('menuitem', { name: en.timeline.copyExternalLink, exact: true })
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(thread).toBeVisible();

    await openActions(reply);
    await actions.locator('.quick-reaction').first().click();
    await expect
      .poll(
        async () =>
          (await history()).find((event) => event.type === 'm.reaction')?.content['m.relates_to']
      )
      .toMatchObject({ rel_type: 'm.annotation', event_id: replyId });

    await openActions(reply);
    await actions.getByRole('menuitem', { name: en.timeline.pinMessage, exact: true }).click();
    await expect
      .poll(() =>
        admin
          .request<{ pinned: string[] }>(
            'GET',
            `client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.pinned_events/`
          )
          .then((state) => state.pinned)
          .catch(() => [])
      )
      .toEqual([replyId]);

    const resize = thread.getByRole('slider', { name: en.timeline.resizeThread });
    await resize.press('ArrowRight');
    const savedWidth = await resize.getAttribute('aria-valuenow');
    expect(await page.evaluate(() => localStorage.getItem('sable-thread-panel-width'))).toBe(
      savedWidth
    );
  } finally {
    await chooseThreadPresentation(page, en.settings.threadPresentationTimeline);
  }
});
