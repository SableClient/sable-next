import { expect, test } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

// "Create room" sits behind the rail's add menu; rooms.spec.ts covers the page.
const RAIL_DESTINATIONS = [{ link: 'Direct messages', path: '/direct' }] as const;

for (const { link, path } of RAIL_DESTINATIONS) {
  test(`reaches ${path} from the primary navigation`, async ({ page, app }) => {
    await app.openRooms();

    await app.primaryNavigation.getByRole('treeitem', { name: link, exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(
      app.primaryNavigation.getByRole('treeitem', { name: link, exact: true })
    ).toHaveAttribute('aria-current', 'page');
  });
}

// aria-pressed on the panel toggle is which panel is showing.
const MOBILE_DESTINATIONS = [
  { path: '/explore', heading: 'Explore rooms' },
  { path: '/create-room', heading: 'Create a room' },
  { path: '/inbox', heading: 'Inbox' },
] as const;

for (const { path, heading } of MOBILE_DESTINATIONS) {
  test(`shows ${path} instead of the room list on mobile`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);

    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show room list' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
}

test('opens the chats list first, and reaches the new-chat form from there', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/direct');

  const showConversation = page.getByRole('button', { name: 'Show conversation' });
  await expect(showConversation).toHaveAttribute('aria-pressed', 'true');

  // Clipped out of the viewport, so a pointer cannot reach it.
  await showConversation.focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('button', { name: 'Show room list' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await expect(page.getByRole('button', { name: 'Start chat' })).toBeVisible();
});

test('closes settings and returns to the app', async ({ page, app }) => {
  await page.goto('/settings/appearance');
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible({
    timeout: COLD_BOOT_TIMEOUT,
  });

  await app.closeSettings.first().click();

  await expect(page).not.toHaveURL(/\/settings/);
  await expect(app.primaryNavigation).toBeVisible();
});
