import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: () => {} }));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

import { core } from '#lib/core/__mocks__/context.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { setKeyboardInset } from '#lib/ui/titlebar-inset.svelte.js';
import Harness from './ComposerBoardHarness.test.svelte';

beforeEach(() => {
  core.rpc.packs.subscribe.mockResolvedValue({ subscription: 1, packs: [], state: 'loaded' });
});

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
