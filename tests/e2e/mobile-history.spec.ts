import type { Page } from '@playwright/test';

import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test } from './fixtures/test';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 412, height: 915 },
});

const historyLength = (page: Page): Promise<number> => page.evaluate(() => history.length);

async function pickRoom(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name: /^Back to rooms/ }).click();
  await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('treeitem', { name }).click();
  await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'false');
}

function roomName(label: string): string {
  return `${label} ${String(Date.now())}`;
}

function startsWith(name: string): RegExp {
  return new RegExp(`^${name}`);
}

async function createRoomWithMessage(admin: MatrixAdmin, name: string): Promise<string> {
  const roomId = await admin.createRoom({ name });
  await admin.sendMessage(roomId, `Hello from ${name}`);
  return roomId;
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

test('mobile: switching rooms from the list replaces the entry, so back leaves the stack', async ({
  page,
  admin,
}) => {
  const general = roomName('Mobile general');
  const random = roomName('Mobile random');
  await createRoomWithMessage(admin, general);
  await createRoomWithMessage(admin, random);
  await page.goto('/rooms');
  await page.getByRole('treeitem', { name: startsWith(general) }).click();
  await expect(page).toHaveURL(/\/rooms\/[^/]+$/);
  const generalUrl = page.url();
  const length = await historyLength(page);

  await pickRoom(page, startsWith(random));
  expect(page.url()).not.toBe(generalUrl);
  await pickRoom(page, startsWith(general));
  await pickRoom(page, startsWith(random));
  expect(await historyLength(page)).toBe(length);

  await page.goBack();
  await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/rooms\/[^/?]+$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms$/);
});

test('mobile: a settings section pops to the menu, and close returns to the page that opened settings', async ({
  page,
  admin,
}) => {
  const name = roomName('Mobile settings');
  await createRoomWithMessage(admin, name);
  await page.goto('/rooms');
  await page.getByRole('treeitem', { name: startsWith(name) }).click();
  await expect(page).toHaveURL(/\/rooms\/[^/]+$/);
  await page.getByRole('button', { name: /^Back to rooms/ }).click();
  await page.getByRole('link', { name: 'Manage accounts' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole('link', { name: 'Timeline' }).click();
  await expect(page).toHaveURL(/\/settings\/timeline$/);
  const length = await historyLength(page);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await historyLength(page)).toBe(length);

  await page.getByRole('link', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
});

test('mobile: tabs share one history entry, and back from any of them returns to the list', async ({
  page,
}) => {
  await page.goto('/direct');
  const tab = (href: string) => page.locator(`.content-panel .mobile-tools a[href="${href}"]`);
  await page.locator('.navigation-panel .mobile-tools a[href="/inbox"]').click();
  await expect(page).toHaveURL(/\/inbox$/);
  const length = await historyLength(page);

  await tab('/navigate').click();
  await expect(page).toHaveURL(/\/navigate$/);
  await tab('/profile').click();
  await expect(page).toHaveURL(/\/profile$/);
  await tab('/direct').click();
  await expect(page).toHaveURL(/\/direct$/);
  await page.locator('.navigation-panel .mobile-tools a[href="/inbox"]').click();
  await expect(page).toHaveURL(/\/inbox$/);
  expect(await historyLength(page)).toBe(length);

  await page.goBack();
  await expect(page).toHaveURL(/\/direct$/);
});
