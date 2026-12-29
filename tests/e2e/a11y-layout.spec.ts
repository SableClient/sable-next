import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

const ROOM = `/rooms/${encodeURIComponent('!room:example.test')}`;

test.beforeEach(async ({ page, installRoomCore }) => {
  await page.addInitScript(() => {
    navigator.storage.persisted = () => Promise.resolve(true);
  });
  await installRoomCore('ready');
});

for (const size of [
  { width: 1280, height: 720 },
  { width: 390, height: 640 },
]) {
  test(`Tab never lands on something hidden behind a bar at ${String(size.width)} pixels`, async ({
    page,
    app,
  }) => {
    await page.setViewportSize(size);
    await page.goto(ROOM);
    await expect(app.composer).toBeVisible({ timeout: 20_000 });
    const covered: string[] = [];
    let stops = 0;
    for (let press = 0; press < 40; press += 1) {
      await page.keyboard.press('Tab');
      const name = await page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body || element.closest('.screen-reader-only'))
          return null;
        const { left, right, top, bottom } = element.getBoundingClientRect();
        const seen = [0.1, 0.5, 0.9].some((x) =>
          [0.1, 0.5, 0.9].some((y) => {
            const hit = document.elementFromPoint(
              left + (right - left) * x,
              top + (bottom - top) * y
            );
            return (element.closest('button') ?? element).contains(hit);
          })
        );
        return seen ? '' : element.outerHTML.slice(0, 120);
      });
      if (name !== null) stops += 1;
      if (name) covered.push(name);
    }
    expect(stops).toBeGreaterThan(10);
    expect(covered).toEqual([]);
  });
}
