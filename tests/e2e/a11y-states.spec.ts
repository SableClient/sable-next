import { violations, type KnownViolation } from './fixtures/a11y';
import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

const ROOM_ID = '!room:example.test';
const BADGE_TEXT: KnownViolation = {
  rule: 'label-content-name-mismatch',
  html: /data-tooltip-trigger/,
  reason: 'an unread badge keeps its screen reader text inside a control named by aria-label',
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

test('the session restore error has no violations', async ({ page, installRoomCore }) => {
  await installRoomCore('error');
  await page.goto('/rooms');
  await expect(
    page.getByRole('heading', { name: 'Unable to restore your session.' })
  ).toBeVisible();
  expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`the app shell and a room have no violations in the ${theme} theme`, async ({
    app,
    page,
    installRoomCore,
  }) => {
    await page.addInitScript((theme) => {
      localStorage.setItem('sable-preferences', JSON.stringify({ theme }));
    }, theme);
    await installRoomCore('ready');
    await app.openRooms();
    await expect(app.primaryNavigation).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);

    await app.openRoom(ROOM_ID);
    await expect(app.composer).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);
  });
}

test.describe('phone viewport', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the room list and a room have no violations', async ({ app, page, installRoomCore }) => {
    await installRoomCore('ready');
    await app.openRooms();
    await expect(app.primaryNavigation).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);

    await app.openRoom(ROOM_ID);
    await expect(app.composer).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);
  });
});
