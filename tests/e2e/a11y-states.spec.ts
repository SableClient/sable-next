import { violations, type KnownViolation } from './fixtures/a11y';
import { expect, test } from './fixtures/test';

const BADGE_TEXT: KnownViolation = {
  rule: 'label-content-name-mismatch',
  html: /data-tooltip-trigger/,
  reason: 'an unread badge keeps its screen reader text inside a control named by aria-label',
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

for (const theme of ['light', 'dark'] as const) {
  test(`the app shell and a room have no violations in the ${theme} theme`, async ({
    app,
    page,
    scratchRoom,
  }) => {
    await page.addInitScript((theme) => {
      localStorage.setItem('sable-preferences', JSON.stringify({ theme }));
    }, theme);
    await app.openRooms();
    await expect(app.primaryNavigation).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);

    await app.openRoom(scratchRoom.roomId);
    await expect(app.composer).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);
  });
}

test.describe('phone viewport', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the room list and a room have no violations', async ({ app, page, scratchRoom }) => {
    await app.openRooms();
    await expect(app.primaryNavigation).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);

    await app.openRoom(scratchRoom.roomId);
    await expect(app.composer).toBeVisible();
    expect(await violations(page, { known: [BADGE_TEXT] })).toEqual([]);
  });
});
