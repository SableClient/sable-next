import { expect, test } from './fixtures/test';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 412, height: 915 },
});

function roomName(label: string): string {
  return `${label} ${String(Date.now())}`;
}

function startsWith(name: string): RegExp {
  return new RegExp(`^${name}`);
}

for (const [source, returnToLive] of [
  ['reply', false],
  ['link', true],
] as const) {
  test(`mobile: back after ${source} jumps${returnToLive ? ' and jump to latest' : ''}`, async ({
    page,
    admin,
    timeline,
  }) => {
    const name = roomName('Mobile jumps');
    const roomId = await admin.createRoom({ name });
    const targets: Record<string, string> = {};
    for (const id of ['one', 'two']) targets[id] = await admin.sendMessage(roomId, `Target ${id}`);
    for (let index = 0; index < (returnToLive ? 40 : 0); index += 1) {
      await admin.sendMessage(roomId, `History ${String(index)}`);
    }
    for (const id of ['one', 'two']) {
      const link = `https://matrix.to/#/${roomId}/${targets[id]}`;
      await admin.sendMessage(
        roomId,
        `Jump ${id}`,
        source === 'link'
          ? {
              format: 'org.matrix.custom.html',
              formatted_body: `<a href="${link}">Jump ${id}</a>`,
            }
          : { 'm.relates_to': { 'm.in_reply_to': { event_id: targets[id] } } }
      );
    }

    await page.goto('/rooms');
    await page.getByRole('treeitem', { name: startsWith(name) }).click();
    await expect(page).toHaveURL(/\/rooms\/[^/]+$/);
    await expect(page.locator('.timeline-viewport:not(.initial)')).toBeVisible();

    for (const id of ['one', 'two']) {
      if (returnToLive) await timeline.scrollToBottomAndNotify();
      if (source === 'link') {
        await page.getByRole('link', { name: `Jump ${id}`, exact: true }).click();
      } else {
        await page
          .locator('[data-event-id]')
          .filter({ hasText: `Jump ${id}` })
          .locator('.reply-preview')
          .click();
      }
      await expect.poll(() => new URL(page.url()).searchParams.get('event')).toBe(targets[id]);
      await expect(page.locator(`[data-event-id="${targets[id]}"]`)).toBeInViewport();
    }

    if (returnToLive) {
      await page.getByRole('button', { name: 'Jump to latest', exact: true }).click();
      await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
    }

    await page.goBack();
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/\/rooms\/[^/?]+$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/rooms$/);
  });
}
