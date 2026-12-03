import type { Locator } from '@playwright/test';
import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';
import { timelineItem } from './fixtures/timeline-items';

test.use({ storageState: SIGNED_OUT });

test('thread panel actions target the thread', async ({ app, page, core, installRoomCore }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('sable-preferences', JSON.stringify({ threadPresentation: 'panel' }));
  });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');

  const parent = page.locator('.room-view > .timeline');
  await expect(parent.locator('[contenteditable="true"]').first()).toBeVisible({
    timeout: 45_000,
  });
  const root = {
    ...timelineItem('root', 'Original discussion'),
    thread_summary: {
      num_replies: 2,
      latest_body: 'A reply',
      latest_sender: '@bob:example.test',
      latest_emotes: [],
    },
  };
  await core.emitTimelineDiff(await core.subscription(), [{ op: 'reset', values: [root] }]);
  const opener = parent.locator('.thread-summary');
  await expect(opener).toHaveCount(1);
  await opener.click();
  const thread = page.getByRole('region', { name: en.timeline.thread, exact: true });
  await expect(thread).toBeVisible();
  await core.emitTimelineDiff(await core.subscription(1), [
    {
      op: 'reset',
      values: [
        root,
        { ...timelineItem('reply', 'Reply from Alice'), thread_root: root.event_id },
        {
          ...timelineItem('own', 'My earlier reply'),
          thread_root: root.event_id,
          is_own: true,
        },
      ],
    },
  ]);
  await expect(thread.locator('[data-item-id="own"]')).toBeVisible();

  const calls = () => page.evaluate(() => window.__e2eCalls);
  const editor = thread.locator('[contenteditable="true"]').first();
  await editor.fill('New thread reply');
  await thread.getByRole('button', { name: en.timeline.sendMessage, exact: true }).click();
  await expect.poll(calls).toContainEqual({
    method: 'messages.send',
    params: expect.objectContaining({
      room_id: '!room:example.test',
      body: 'New thread reply',
      thread_root: root.event_id,
    }),
  });
  await expect(editor).toBeEmpty();

  const reply = thread.locator('[data-item-id="reply"] .message');
  const actions = page.getByRole('menu');
  async function openActions(message: Locator): Promise<void> {
    await message.click({ button: 'right' });
    await expect(actions).toBeVisible();
  }
  await openActions(reply);
  await actions.getByRole('menuitem', { name: en.timeline.reply, exact: true }).click();
  await editor.fill('Answer to Alice');
  await thread.getByRole('button', { name: en.timeline.sendMessage, exact: true }).click();
  await expect.poll(calls).toContainEqual({
    method: 'messages.send',
    params: expect.objectContaining({
      body: 'Answer to Alice',
      thread_root: root.event_id,
      in_reply_to: '$reply:example.test',
    }),
  });

  await openActions(thread.locator('[data-item-id="own"] .message'));
  await actions.getByRole('menuitem', { name: en.timeline.editMessage, exact: true }).click();
  await expect(editor).toHaveText('My earlier reply');
  // The composer takes focus a frame after the edit loads, which would undo fill's selection.
  await expect(editor).toBeFocused();
  await editor.fill('Edited thread reply');
  await expect(editor).toHaveText('Edited thread reply');
  await editor.press('Enter');
  await expect.poll(calls).toContainEqual({
    method: 'messages.edit',
    params: expect.objectContaining({
      event_id: '$own:example.test',
      body: 'Edited thread reply',
      thread_root: root.event_id,
    }),
  });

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
  await expect.poll(calls).toContainEqual({
    method: 'messages.react',
    params: expect.objectContaining({
      event_id: '$reply:example.test',
      key: '🎉',
      thread_root: root.event_id,
    }),
  });
  await openActions(reply);
  await actions.getByRole('menuitem', { name: en.timeline.pinMessage, exact: true }).click();
  await expect.poll(calls).toContainEqual({
    method: 'timeline.set_pinned',
    params: { room_id: '!room:example.test', event_id: '$reply:example.test', pinned: true },
  });

  const resize = thread.getByRole('slider', { name: en.timeline.resizeThread });
  await resize.press('ArrowRight');
  const savedWidth = await resize.getAttribute('aria-valuenow');
  expect(await page.evaluate(() => localStorage.getItem('sable-thread-panel-width'))).toBe(
    savedWidth
  );
});
