import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

function lobby(spaceId: string): string {
  return `/space/${encodeURIComponent(spaceId)}/lobby`;
}

function region(page: import('@playwright/test').Page) {
  return page.getByRole('region', { name: 'Lobby' });
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
});

function sectionWith(page: import('@playwright/test').Page, room: string) {
  return region(page).locator('.section', {
    has: page.locator('.room-name', { hasText: room }),
  });
}

test('the keyboard move sends one order for the room that moved', async ({ page, spaceTree }) => {
  await page.goto(lobby(spaceTree.alphaId));

  const rooms = sectionWith(page, 'Late Arrival').locator('.room-name');
  await expect(rooms).toHaveText([/Late Arrival/, /Middle Room/, /Tail Room/], {
    timeout: 60_000,
  });

  const tail = spaceTree.children.find((child) => child.name === 'Tail Room');
  const middle = spaceTree.children.find((child) => child.name === 'Middle Room');
  if (!tail || !middle) throw new Error('missing seeded children');
  const before = await spaceTree.account.spaceChild(spaceTree.alphaId, middle.roomId);

  await page
    .locator('.room', { has: page.locator('.room-name', { hasText: 'Tail Room' }) })
    .getByRole('button', { name: 'Room options' })
    .click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();

  await expect(rooms).toHaveText([/Late Arrival/, /Tail Room/, /Middle Room/], {
    timeout: 30_000,
  });

  await expect
    .poll(() =>
      spaceTree.account.spaceChild(spaceTree.alphaId, tail.roomId).then((edge) => edge.order)
    )
    .toEqual(expect.any(String));
  const after = await spaceTree.account.spaceChild(spaceTree.alphaId, middle.roomId);
  expect(after.order).toBe(before.order);
});
