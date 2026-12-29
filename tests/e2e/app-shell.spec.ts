// Real stack. Anything needing a scripted transport belongs in
// timeline-anchoring.spec.ts or timeline-transport.spec.ts.

import { expect, test, SIGNED_OUT } from './fixtures/test';
import { TIMELINE_MESSAGE_COUNT, TIMELINE_ROOM_NAME } from './fixtures/continuwuity';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test.use({ storageState: SIGNED_OUT });

const LATEST = `Timeline message ${String(TIMELINE_MESSAGE_COUNT - 1)}`;

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
});

test('opens a desktop room from the list at latest', async ({ app, timeline, signIn }) => {
  await signIn();
  await expect(app.roomLink(TIMELINE_ROOM_NAME)).toBeVisible({ timeout: 15_000 });
  await app.openRoomFromList(TIMELINE_ROOM_NAME);

  await timeline.expectAtLatest(LATEST);
});

test('keeps the latest message visible when the composer grows', async ({
  page,
  app,
  timeline,
  homeserver,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await signIn();
  await app.openRoom(homeserver.timelineRoomId);
  await timeline.expectAtLatest(LATEST);

  await app.composer.fill(
    Array.from({ length: 6 }, (_, index) => `Line ${String(index + 1)}`).join('\n')
  );

  await timeline.expectAtLatest(LATEST);
});

test('a matrix.to link redirects into the room it names', async ({
  app,
  timeline,
  homeserver,
  signIn,
  page,
}) => {
  const eventId = homeserver.timelineEventIds[10];
  await signIn();
  await app.openMatrixToLink(homeserver.timelineRoomId, eventId);

  await expect(page).toHaveURL(
    `/rooms/${encodeURIComponent(homeserver.timelineRoomId)}?event=${encodeURIComponent(eventId)}`,
    { timeout: COLD_BOOT_TIMEOUT }
  );
  await expect(timeline.message('Timeline message 10')).toBeInViewport();
});
