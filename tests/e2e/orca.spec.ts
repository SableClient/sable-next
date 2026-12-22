import { orcaTest } from '@guidepup/playwright';
import { mergeTests } from '@playwright/test';

import { expect, test as sable, SIGNED_OUT } from './fixtures/test';

const test = mergeTests(sable, orcaTest);

test.use({ storageState: SIGNED_OUT, orcaStartOptions: { capture: true } });

test.beforeEach(async ({ app, page, installRoomCore, orca }) => {
  await installRoomCore('ready');
  await page.goto(`/rooms/${encodeURIComponent('!room:example.test')}`);
  await expect(app.composer).toBeVisible({ timeout: 30_000 });
  await orca.navigateToWebContent();
  await app.composer.focus();
  await orca.clearSpokenPhraseLog();
});

test('Orca speaks a new message once', async ({ page, orca }) => {
  await page.evaluate(() => {
    setTimeout(() => {
      window.__e2eReceiveMessage('Dinner is ready');
    }, 200);
  });
  await orca.press('Shift');

  const spoken = (await orca.spokenPhraseLog()).join('\n');
  expect(spoken.match(/Dinner is ready/g)).toHaveLength(1);
});

test('Orca reads a focused message with its sender and text', async ({ page, orca }) => {
  const focused = page.getByRole('article').and(page.locator(':focus'));
  await expect(async () => {
    await orca.press('Shift+Tab');
    await expect(focused).toHaveCount(1, { timeout: 500 });
  }).toPass();
  expect(await orca.lastSpokenPhrase()).toMatch(/Alice General message \d+/);
});
