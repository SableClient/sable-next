import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT, viewport: { width: 1280, height: 900 } });

for (const entry of ['lobby button', 'space menu']) {
  test(`opening a space timeline from its ${entry} keeps its sidebar selected`, async ({
    page,
    spaceTree,
  }) => {
    const alpha = encodeURIComponent(spaceTree.alphaId);
    await spaceTree.account.sendMessage(spaceTree.alphaId, 'Alpha message');
    await page.addInitScript(() => {
      localStorage.setItem('sable-preferences', JSON.stringify({ developerTools: true }));
    });
    await page.goto(entry === 'lobby button' ? `/space/${alpha}/lobby` : '/rooms');

    const sidebar = page.getByRole('navigation', { name: 'Primary navigation' });
    const space = sidebar.getByRole('treeitem', { name: 'Alpha', exact: true });
    if (entry === 'lobby button') {
      await page.getByRole('button', { name: en.room.menuShowSpaceTimeline, exact: true }).click();
    } else {
      await space.click({ button: 'right' });
      await page.getByRole('menuitem', { name: en.room.menuShowSpaceTimeline }).click();
    }

    const timelineUrl = new RegExp(`/space/${alpha}/${alpha}\\?timeline=events$`);
    await expect(page).toHaveURL(timelineUrl);
    await expect(sidebar.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();
    await expect(space).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('feed', { name: 'Timeline' })).toContainText('Alpha message');

    await page.reload();
    await expect(space).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();
    await expect(page.getByRole('feed', { name: 'Timeline' })).toContainText('Alpha message');

    await sidebar.getByRole('treeitem', { name: en.nav.unspaced, exact: true }).click();
    await space.click();
    await expect(page).toHaveURL(timelineUrl);
    await expect(sidebar.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();
  });
}
