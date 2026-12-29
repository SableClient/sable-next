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
