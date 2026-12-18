import en from '../../src/locales/en.json' with { type: 'json' };
import { expect, test } from './fixtures/test';

test.use({ viewport: { width: 1280, height: 900 } });

test('opens a joined room from Explore spaces when Home is disabled', async ({
  page,
  app,
  admin,
  scratchRoom,
}) => {
  await admin.sendMessage(scratchRoom.roomId, 'Visible after explore');
  await app.openRooms();

  const explore = app.primaryNavigation.getByRole('link', { name: en.nav.exploreRoomsAndSpaces });
  await explore.click();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(explore).toHaveAttribute('aria-current', 'page');
  await app.primaryNavigation.getByRole('treeitem', { name: scratchRoom.name }).click();

  await expect(page).toHaveURL(new RegExp(`/rooms/${encodeURIComponent(scratchRoom.roomId)}$`));
  await expect(page.getByRole('feed', { name: 'Timeline' })).toContainText('Visible after explore');
});
