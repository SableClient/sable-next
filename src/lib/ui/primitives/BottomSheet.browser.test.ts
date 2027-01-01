import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: () => {} }));

import Harness from './BottomSheetHarness.test.svelte';

beforeEach(async () => {
  await page.viewport(844, 390);
  document.documentElement.dataset.tauriOs = 'ios';
  document.documentElement.style.setProperty('--safe-area-inset-bottom', '21px');
});

afterEach(async () => {
  delete document.documentElement.dataset.tauriOs;
  document.documentElement.style.removeProperty('--keyboard-height');
  document.documentElement.style.removeProperty('--safe-area-inset-left');
  document.documentElement.style.removeProperty('--safe-area-inset-right');
  document.documentElement.style.removeProperty('--safe-area-inset-bottom');
  await page.viewport(414, 800);
});

test('a downward swipe dismisses only once the sheet content is scrolled to its top', async () => {
  const screen = await render(Harness);
  const dialog = screen.getByRole('dialog', { name: 'Options' });
  await expect.element(dialog).toBeVisible();
  const body = dialog.element().querySelector('.sheet-body') as HTMLElement;
  const option = screen.getByRole('button', { name: 'Option 6', exact: true }).element();
  function swipeClaimed(): boolean {
    const at = (clientY: number) => [
      new Touch({ identifier: 1, target: option, clientX: 100, clientY }),
    ];
    option.dispatchEvent(new TouchEvent('touchstart', { touches: at(100), bubbles: true }));
    const move = new TouchEvent('touchmove', { touches: at(160), bubbles: true, cancelable: true });
    option.dispatchEvent(move);
    option.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true }));
    return move.defaultPrevented;
  }

  body.scrollTop = 40;
  expect(swipeClaimed()).toBe(false);

  body.scrollTop = 0;
  expect(swipeClaimed()).toBe(true);
});
