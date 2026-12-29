import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  holdOverlayBack: () => {},
}));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';
import { goto, resetNavigation } from '#lib/test-support/app-navigation.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import SettingsPanelHarness from './SettingsPanelHarness.test.svelte';

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateReducedMotion: (motion: 'reduce' | 'no-preference') => Promise<void>;
  }
}

beforeEach(async () => {
  resetNavigation();
  await page.viewport(412, 915);
  Object.assign(core, { session: { user_id: '@me:example.org' }, encryption: null });
  core.commands = core;
});

afterEach(async () => {
  await page.viewport(414, 800);
});

function touchAt(target: Element, x: number, y: number): Touch[] {
  return [new Touch({ identifier: 1, target, clientX: x, clientY: y })];
}

async function swipeRight(
  target: Element,
  fromX: number,
  toX: number,
  stepMs = 0,
  y = 400
): Promise<void> {
  const fire = (type: string, x: number) =>
    target.dispatchEvent(
      new TouchEvent(type, {
        touches: type === 'touchend' ? [] : touchAt(target, x, y),
        bubbles: true,
        cancelable: true,
      })
    );
  fire('touchstart', fromX);
  for (let x = fromX + 12; x <= toX; x += 12) {
    if (stepMs > 0) await new Promise((resolve) => setTimeout(resolve, stepMs));
    fire('touchmove', x);
  }
  fire('touchend', toX);
}

test('mobile: holding a setting copies its link instead of toggling it', async () => {
  const written: string[] = [];
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation((text) => {
    written.push(text);
    return Promise.resolve();
  });
  const screen = await render(SettingsPanelHarness, { section: 'timeline', shallow: true });
  const row = document.getElementById('hide-read-receipts');
  if (!row) throw new Error('the row is not rendered');
  row.scrollIntoView();
  const icon = row.querySelector('.anchor-link');
  if (!icon) throw new Error('the row has no copy link button');
  expect(getComputedStyle(icon).display).toBe('none');
  const toggle = screen.getByRole('switch', { name: 'Hide read receipts' });
  const before = toggle.element().getAttribute('aria-checked');
  const title = screen.getByText('Hide read receipts', { exact: true }).element();
  const box = title.getBoundingClientRect();
  const init = {
    pointerType: 'touch',
    isPrimary: true,
    bubbles: true,
    clientX: box.left + 4,
    clientY: box.top + box.height / 2,
  };

  title.dispatchEvent(new PointerEvent('pointerdown', init));
  await expect.poll(() => written.length, { timeout: 3000 }).toBe(1);
  title.dispatchEvent(new PointerEvent('pointerup', init));

  expect(written[0]).toContain('/settings/timeline?focus=hide-read-receipts');
  expect(toasts.items.some((item) => item.message === 'Link copied')).toBe(true);
  expect(toggle.element().getAttribute('aria-checked')).toBe(before);
});

test('mobile: swiping a page right goes back to the list', async () => {
  const screen = await render(SettingsPanelHarness, { section: 'timeline', shallow: true });
  const page_ = screen.getByRole('region', { name: 'Timeline' }).element();

  await swipeRight(page_, 40, 80, 60);
  expect(goto).not.toHaveBeenCalled();

  await swipeRight(page_, 40, 340);
  await expect.poll(() => goto.mock.calls.length).toBe(1);
  expect(goto.mock.calls[0][0]).toBe('/settings');
});

test('mobile: dragging a slider does not swipe the page away', async () => {
  const screen = await render(SettingsPanelHarness, { section: 'appearance', shallow: true });
  const slider = screen.getByRole('slider').first().element();
  slider.scrollIntoView();
  const box = slider.getBoundingClientRect();

  await swipeRight(slider, box.left + 4, box.right, 0, box.top + box.height / 2);

  expect(goto).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole('button', { name: 'Appearance', exact: true }))
    .toBeVisible();
});
