import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';
import { chooseThreadPresentation, threadRegion, threadRelation } from './fixtures/threads';

test.use({ viewport: { width: 1400, height: 900 } });

const presentations = [
  ['timeline', en.settings.threadPresentationTimeline],
  ['panel', en.settings.threadPresentationPanel],
] as const;

function seedThread(admin: MatrixAdmin, roomId: string, rootId: string) {
  return (body: string, quoted?: string) =>
    admin.sendMessage(roomId, body, {
      'm.relates_to': {
        ...threadRelation(rootId)['m.relates_to'],
        ...(quoted ? { is_falling_back: false, 'm.in_reply_to': { event_id: quoted } } : {}),
      },
    });
}

for (const [presentation, label] of presentations) {
  test(`${presentation} thread quotes jump to messages`, async ({ app, page, admin }) => {
    const roomId = await admin.createRoom({ name: `Thread quotes ${String(Date.now())}` });
    const rootId = await admin.sendMessage(roomId, 'Original discussion');
    const reply = seedThread(admin, roomId, rootId);
    const targetId = await reply('Quoted message');
    for (let index = 0; index < 30; index += 1) await reply(`Thread history ${String(index)}`);
    const quoteId = await reply('Answer to the quoted message', targetId);

    await chooseThreadPresentation(page, label);
    try {
      await app.openRoom(roomId);
      await page
        .locator('.room-view > .timeline')
        .getByRole('button', { name: /\d+ repl/ })
        .click();
      const thread = threadRegion(page);
      await expect(thread).toBeVisible();

      const quote = thread.locator(`[data-event-id="${quoteId}"] .reply-preview`);
      await expect(quote).toBeInViewport();
      await expect(thread.locator(`[data-event-id="${targetId}"]`)).not.toBeInViewport();
      await quote.click();
      await expect(thread.locator(`[data-event-id="${targetId}"]`)).toBeInViewport();
      await expect(thread).toBeVisible();
      expect(new URL(page.url()).searchParams.has('event')).toBe(false);
    } finally {
      await chooseThreadPresentation(page, en.settings.threadPresentationTimeline);
    }
  });

  test(`${presentation} thread quotes load older messages and return`, async ({
    app,
    page,
    admin,
  }) => {
    const roomId = await admin.createRoom({ name: `Thread older quotes ${String(Date.now())}` });
    const rootId = await admin.sendMessage(roomId, 'Original discussion');
    const reply = seedThread(admin, roomId, rootId);
    const olderId = await reply('Oldest quoted message');
    for (let index = 0; index < 90; index += 1) await reply(`Thread history ${String(index)}`);
    const quoteId = await reply('Answer to the oldest message', olderId);

    await chooseThreadPresentation(page, label);
    try {
      await app.openRoom(roomId);
      await page
        .locator('.room-view > .timeline')
        .getByRole('button', { name: /\d+ repl/ })
        .click();
      const thread = threadRegion(page);
      await expect(thread).toBeVisible();

      const quote = thread.locator(`[data-event-id="${quoteId}"] .reply-preview`);
      await expect(quote).toBeInViewport();
      await expect(thread.locator(`[data-event-id="${olderId}"]`)).toHaveCount(0);
      await quote.click();
      await expect(thread.locator(`[data-event-id="${olderId}"]`)).toBeInViewport();
      await thread.getByRole('button', { name: en.timeline.jumpBack, exact: true }).click();
      await expect(thread.locator(`[data-event-id="${quoteId}"]`)).toBeInViewport();
      await expect(thread).toBeVisible();
      expect(new URL(page.url()).searchParams.has('event')).toBe(false);
    } finally {
      await chooseThreadPresentation(page, en.settings.threadPresentationTimeline);
    }
  });
}
