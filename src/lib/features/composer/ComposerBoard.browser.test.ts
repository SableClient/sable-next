import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: () => {} }));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/emoji/load-packs.js', () => ({
  isPackChange: () => false,
  loadPacks: (_commands: unknown, _roomId: string, apply: (packs: never[]) => void) => {
    apply([]);
    return Promise.resolve(true);
  },
}));

import { setPreference } from '#lib/settings/preferences.svelte.js';
import { setKeyboardInset } from '#lib/ui/titlebar-inset.svelte.js';
import Harness from './ComposerBoardHarness.test.svelte';

afterEach(async () => {
  setKeyboardInset(0);
  setPreference('composerGifButton', true);
  setPreference('composerStickerButton', true);
  setPreference('composerEmoteButton', true);
  setPreference('keepEmojiSheetOpen', true);
  await page.viewport(414, 800);
});

test('the board opens above the composer and fits beside an overlaid keyboard', async () => {
  await page.viewport(1180, 820);
  setKeyboardInset(400);
  const screen = await render(Harness, { top: 360 });

  await screen.getByRole('button').first().click();
  await expect.poll(() => document.querySelector('.board')).not.toBeNull();
  const board = document.querySelector('.board') as HTMLElement;

  await expect.poll(() => board.getBoundingClientRect().bottom).toBeLessThanOrEqual(360);
  expect(board.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
});

test('no board button shows when the gif, sticker and emote buttons are all off', async () => {
  await page.viewport(1180, 820);
  setPreference('composerGifButton', false);
  setPreference('composerStickerButton', false);
  setPreference('composerEmoteButton', false);
  const screen = await render(Harness, { top: 360, open: true });

  expect(screen.container.querySelectorAll('button')).toHaveLength(0);
  await expect.poll(() => document.querySelector('.board')).not.toBeNull();
  const board = document.querySelector('.board') as HTMLElement;
  await expect.poll(() => board.getBoundingClientRect().bottom).toBeLessThanOrEqual(360);
  await expect.poll(() => board.getBoundingClientRect().top).toBeGreaterThan(0);
});

test('the mobile sheet stays open while emoji are picked one after another', async () => {
  const onPickUnicode = vi.fn();
  await render(Harness, { top: 360, open: true, desktop: false, onPickUnicode });

  const emoji = page.getByRole('gridcell', { name: 'grinning', exact: true });
  await emoji.click();
  await emoji.click();

  expect(onPickUnicode).toHaveBeenCalledTimes(2);
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('[role="status"]:has(.preview-emoji)')?.textContent)
    .toContain('Added grinning');
});

test('the mobile sheet closes after a pick when it is set not to stay open', async () => {
  setPreference('keepEmojiSheetOpen', false);
  const onPickUnicode = vi.fn();
  await render(Harness, { top: 360, open: true, desktop: false, onPickUnicode });

  await page.getByRole('gridcell', { name: 'grinning', exact: true }).click();

  expect(onPickUnicode).toHaveBeenCalledTimes(1);
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
});

test('shift-click picks an emoji and keeps the board open, a plain click closes it', async () => {
  await page.viewport(1180, 820);
  const onPickUnicode = vi.fn();
  await render(Harness, { top: 360, open: true, onPickUnicode });

  const grinning = page.getByRole('gridcell', { name: 'grinning', exact: true });
  await grinning.click({ modifiers: ['Shift'] });
  await grinning.click({ modifiers: ['Shift'] });
  expect(onPickUnicode).toHaveBeenCalledTimes(2);
  expect(document.querySelector('.board')).not.toBeNull();

  await grinning.click();
  expect(onPickUnicode).toHaveBeenCalledTimes(3);
  await expect.poll(() => document.querySelector('.board')).toBeNull();
});
