import type { Page } from '@playwright/test';

import { expect, test, SIGNED_OUT } from './fixtures/test';

test.use({ storageState: SIGNED_OUT });

const ROOM = `/rooms/${encodeURIComponent('!room:example.test')}`;

const pages = [
  { path: ROOM, content: (page: Page) => page.getByRole('article').last() },
  { path: '/rooms', content: (page: Page) => page.getByRole('treeitem').first() },
  { path: '/settings/appearance', content: (page: Page) => page.getByRole('switch').first() },
];

test.beforeEach(async ({ page, installRoomCore }) => {
  await page.addInitScript(() => {
    navigator.storage.persisted = () => Promise.resolve(true);
  });
  await installRoomCore('ready');
});

function unusable(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('[role="dialog"][aria-modal="true"]') ?? document;
    return [
      ...root.querySelectorAll<HTMLElement>(
        'button:not([role="slider"]), a[href], [role="textbox"]'
      ),
    ]
      .filter((element) =>
        element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      )
      .filter(
        (element) =>
          !element.closest('[inert], [aria-hidden="true"], .screen-reader-only, .skip-link')
      )
      .filter((element) => {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const { left, right, top, bottom } = element.getBoundingClientRect();
        if (right - left < 16 || bottom - top < 16) return true;
        return ![0.1, 0.5, 0.9].some((x) => {
          const hit = document.elementFromPoint(left + (right - left) * x, (top + bottom) / 2);
          return element.contains(hit);
        });
      })
      .map((element) => element.getAttribute('aria-label') ?? element.textContent.trim());
  });
}

const layouts = [
  {
    criterion: 'text at 200%',
    size: { width: 1280, height: 720 },
    css: 'html { font-size: 200% !important }',
  },
  { criterion: '320 pixels wide', size: { width: 320, height: 640 }, css: '' },
  { criterion: '256 pixels high', size: { width: 1280, height: 256 }, css: '' },
  {
    criterion: 'wider text spacing',
    size: { width: 1280, height: 720 },
    css: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }',
  },
];

for (const { criterion, size, css } of layouts) {
  test(`every control stays usable with ${criterion}`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const { path, content } of pages) {
      await page.goto(path);
      await expect(content(page), path).toBeVisible({ timeout: 20_000 });
      if (css) await page.addStyleTag({ content: css });
      await expect.poll(() => unusable(page), { message: path }).toEqual([]);
    }
  });
}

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
