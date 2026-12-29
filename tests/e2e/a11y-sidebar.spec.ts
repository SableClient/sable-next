import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

test('Left and Right expand a space folder and move into and out of it', async ({
  page,
  spacesLogin,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await spacesLogin();
  const rail = page.locator('[data-focus-region="spaces"]');
  const space = (name: string) => rail.getByRole('treeitem', { name, exact: true });
  await expect(space('Beta')).toBeVisible({ timeout: 30_000 });

  await expect(async () => {
    await space('Beta').dragTo(space('Alpha'));
    await expect(space('Folder Alpha, Beta')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });

  const folder = space('Folder Alpha, Beta');
  await folder.focus();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('ArrowRight');
  const collapse = space('Collapse Alpha, Beta');
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await collapse.focus();

  await page.keyboard.press('ArrowRight');
  await expect(space('Alpha')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(collapse).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(space('Folder Alpha, Beta')).toHaveAttribute('aria-expanded', 'false');
});
