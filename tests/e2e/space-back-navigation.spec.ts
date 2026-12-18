import type { Page } from '@playwright/test';

import { expect, test, SIGNED_OUT, type SpaceTree } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

const spaces = ['Alpha', 'Beta'] as const;

type Spaces = {
  root: (name: string) => string;
  general: (name: string) => string;
  random: (name: string) => string;
};

function paths(tree: SpaceTree): Spaces {
  const spaceIds: Record<string, string> = { Alpha: tree.alphaId, Beta: tree.betaId };
  const root = (name: string) => `/space/${encodeURIComponent(spaceIds[name])}`;
  const [generalRoom, randomRoom] = tree.children;
  return {
    root,
    general: (name) => `${root(name)}/${encodeURIComponent(generalRoom.roomId)}`,
    random: (name) => `${root(name)}/${encodeURIComponent(randomRoom.roomId)}`,
  };
}

async function setUp(page: Page, tree: SpaceTree): Promise<Spaces> {
  const { general } = paths(tree);
  const [generalRoom, randomRoom] = tree.children;
  await tree.account.addSpaceChild(tree.betaId, generalRoom.roomId);
  await tree.account.addSpaceChild(tree.betaId, randomRoom.roomId);
  await page.addInitScript(
    (saved) => {
      localStorage.setItem('sable-space-paths', JSON.stringify(saved));
    },
    {
      [tree.alphaId]: general('Alpha'),
      [tree.betaId]: general('Beta'),
    }
  );
  return paths(tree);
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('mobile: Back returns to the selected space', async ({ page, spaceTree }) => {
    const { general, random } = await setUp(page, spaceTree);
    const [generalRoom, randomRoom] = spaceTree.children;
    await page.goto('/rooms');
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(nav.getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
    const drawer = page.locator('#drawer-toggle');
    const generalLink = nav.getByRole('treeitem', { name: new RegExp(`^${generalRoom.name}`) });
    const randomLink = nav.getByRole('treeitem', { name: new RegExp(`^${randomRoom.name}`) });

    for (const name of spaces) {
      await nav.getByRole('treeitem', { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${general(name)}$`));
      await expect(drawer).toHaveAttribute('aria-pressed', 'true');

      await generalLink.click();
      await expect(drawer).toHaveAttribute('aria-pressed', 'false');
      await page.goBack();
      await expect(drawer).toHaveAttribute('aria-pressed', 'true');
      await expect(nav.getByRole('heading', { name, exact: true })).toBeVisible();

      await randomLink.click();
      await expect(page).toHaveURL(new RegExp(`${random(name)}$`));
      await expect(drawer).toHaveAttribute('aria-pressed', 'false');
      await page.goBack();
      await expect(drawer).toHaveAttribute('aria-pressed', 'true');
      await expect(page).toHaveURL(new RegExp(`${random(name)}$`));
      await expect(randomLink).toHaveAttribute('aria-current', 'page');
      await expect(nav.getByRole('heading', { name, exact: true })).toBeVisible();
      await page.goForward();
      await expect(page).toHaveURL(new RegExp(`${random(name)}$`));
      await expect(drawer).toHaveAttribute('aria-pressed', 'false');

      if (name === 'Beta') {
        await page.reload();
        await expect(drawer).toHaveAttribute('aria-pressed', 'false');
      }
      await page.getByRole('button', { name: /^Back to rooms/ }).click();
      await expect(drawer).toHaveAttribute('aria-pressed', 'true');
      await expect(page).toHaveURL(new RegExp(`${random(name)}$`));
    }

    await page.goBack();
    await expect(page).toHaveURL(/\/rooms$/);
  });

  test('mobile: Back closes dialogs before returning to the list', async ({ page, spaceTree }) => {
    const { root, general } = await setUp(page, spaceTree);
    const [generalRoom] = spaceTree.children;
    await page.goto(root('Alpha'));
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(nav.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();
    await nav.getByRole('treeitem', { name: new RegExp(`^${generalRoom.name}`) }).click();
    await page
      .locator('.room-header')
      .getByRole('button', { name: new RegExp(`^${generalRoom.name}`) })
      .click();
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Leave room', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(2);

    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'More options', exact: true })).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page).toHaveURL(new RegExp(`${general('Alpha')}$`));

    await page.goBack();
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(nav.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${general('Alpha')}$`));

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${root('Alpha')}$`));
  });
});

test('desktop Back keeps the selected space', async ({ page, spaceTree }) => {
  const { general, random } = await setUp(page, spaceTree);
  const [, randomRoom] = spaceTree.children;
  await page.goto('/rooms');
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  await expect(nav.getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();

  for (const name of spaces) {
    await nav.getByRole('treeitem', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${general(name)}$`));
    await nav.getByRole('treeitem', { name: new RegExp(`^${randomRoom.name}`) }).click();
    await expect(page).toHaveURL(new RegExp(`${random(name)}$`));

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${general(name)}$`));
    await expect(nav.getByRole('heading', { name, exact: true })).toBeVisible();
  }
});
