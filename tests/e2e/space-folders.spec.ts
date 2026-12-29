import type { Locator, Page } from '@playwright/test';

import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

function rail(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Primary navigation' });
}

function railLink(page: Page, name: string): Locator {
  return rail(page).getByRole('treeitem', { name, exact: true });
}

function railSpaces(page: Page): Locator {
  return rail(page).locator('.rail-slot a[href^="/space/"]');
}

async function spaceOrder(page: Page): Promise<(string | null)[]> {
  return railSpaces(page).evaluateAll((links) =>
    links.map((link) => link.getAttribute('aria-label'))
  );
}

async function openRail(page: Page): Promise<void> {
  await page.goto('/rooms');
  await expect(railSpaces(page)).toHaveCount(3, { timeout: 90_000 });
}

async function group(page: Page): Promise<void> {
  await expect(async () => {
    await railLink(page, 'Beta').dragTo(railLink(page, 'Alpha'));
    await expect(page.getByRole('treeitem', { name: 'Alpha, Beta' })).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
}

test.beforeEach(async ({ page, spacesLogin }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await spacesLogin();
});

test('dragging one space onto another groups them into a folder', async ({ page }) => {
  await openRail(page);

  await group(page);

  const folder = page.getByRole('treeitem', { name: 'Alpha, Beta' });
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(spaceOrder(page)).resolves.toEqual(['Gamma']);

  await page.reload();
  await expect(page.getByRole('treeitem', { name: 'Alpha, Beta' })).toBeVisible();
});
