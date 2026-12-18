import en from '../../src/locales/en.json' with { type: 'json' };
import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test, SIGNED_OUT, type SpaceTree } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

async function seedPlainRooms(tree: SpaceTree, guest: MatrixAdmin): Promise<string> {
  const plainId = await tree.account.createRoom({ name: 'Plain room' });
  const directId = await tree.account.createRoom({ name: 'Direct chat', invite: [guest.userId] });
  await guest.join(directId);
  await tree.account.request(
    'PUT',
    `client/v3/user/${encodeURIComponent(tree.account.userId)}/account_data/m.direct`,
    {
      [guest.userId]: [directId],
    }
  );
  return plainId;
}

for (const mobile of [false, true]) {
  for (const [place, title, pathOf, row] of [
    [
      'a room',
      en.nav.unspaced,
      (_tree: SpaceTree, plainId: string) => `/rooms/${encodeURIComponent(plainId)}`,
      'Plain room',
    ],
    ['direct messages', en.common.directMessages, () => '/direct', 'Direct chat'],
    [
      'a space lobby',
      'Alpha',
      (tree: SpaceTree) => `/space/${encodeURIComponent(tree.alphaId)}/lobby`,
      'Tail Room',
    ],
  ] as const) {
    test(`${mobile ? 'mobile: ' : ''}Inbox preserves the sidebar from ${place}`, async ({
      page,
      spaceTree,
      guest,
    }) => {
      await page.setViewportSize(
        mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }
      );
      const plainId = await seedPlainRooms(spaceTree, guest);
      const path = pathOf(spaceTree, plainId);
      await page.goto(path);
      const sidebar = page.locator('.sidebar');
      const heading = sidebar.locator('.room-nav-header h2');
      await expect(heading).toHaveText(title, { timeout: 30_000 });
      if (
        mobile &&
        (await page.locator('#drawer-toggle').getAttribute('aria-pressed')) === 'false'
      ) {
        await page.getByRole('button', { name: new RegExp(`^${en.timeline.back}`) }).click();
        await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'true');
      }
      const rooms = sidebar.locator('.room-row');
      await expect(rooms.filter({ hasText: row })).toBeVisible();
      const names = await rooms.allTextContents();
      const selected = await sidebar
        .locator('.rail [aria-current="page"], .room-nav [aria-current="page"]')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
      await sidebar.locator('a[href="/inbox"]').click();
      await expect(page).toHaveURL(/\/inbox$/);
      await expect(
        page.getByRole('tab', { name: en.inbox.notifications, exact: true })
      ).toBeVisible();
      await expect(heading).toHaveText(title);
      expect(await rooms.allTextContents()).toEqual(names);
      for (const href of selected) {
        if (href)
          await expect(sidebar.locator(`a[href="${href}"]`).first()).toHaveAttribute(
            'aria-current',
            'page'
          );
      }
      await page.getByRole('tab', { name: en.room.membersRequests, exact: true }).click();
      await expect(page).toHaveURL(/\/inbox\?tab=requests$/);
      await expect(heading).toHaveText(title);
      expect(await rooms.allTextContents()).toEqual(names);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(heading).toHaveText(title);
    });
  }
}
