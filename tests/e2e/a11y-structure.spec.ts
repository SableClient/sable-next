import { violations, type KnownViolation } from './fixtures/a11y';
import { expect, test, SIGNED_OUT } from './fixtures/test';

const SEPARATOR_SLOT: KnownViolation = {
  rule: 'target-size',
  html: /composer-separator-control/,
  reason: 'the composer board separator slot is 10px wide by design',
};

test.use({ storageState: SIGNED_OUT });

test.beforeEach(async ({ page, signIn }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn();
});

test('every settings category has no accessibility violations', async ({ page }) => {
  await page.goto('/settings/appearance');
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();

  const categories = await page
    .locator('a[href^="/settings/"]')
    .evaluateAll((links) => [
      ...new Set(
        links
          .map((link) => link.getAttribute('href') ?? '')
          .filter((href) => /^\/settings\/[\w-]+$/.test(href))
      ),
    ]);
  expect(categories.length).toBeGreaterThan(3);

  const failing: Record<string, string[]> = {};
  for (const href of categories) {
    await page.goto(href);
    await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
    const found = await violations(page, { known: [SEPARATOR_SLOT] });
    if (found.length) failing[href] = found.map((violation) => violation.id);
  }
  expect(failing).toEqual({});
});
