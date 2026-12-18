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

test.each([
  { os: 'ios', fullHeight: false, keyboard: 0, viewport: 390, bottom: 390 },
  { os: 'ios', fullHeight: true, keyboard: 0, viewport: 390, bottom: 390 },
  { os: 'android', fullHeight: false, keyboard: 0, viewport: 390, bottom: 390 },
  { os: 'android', fullHeight: true, keyboard: 0, viewport: 390, bottom: 390 },
  { os: 'ios', fullHeight: false, keyboard: 190, viewport: 390, bottom: 200 },
  { os: 'ios', fullHeight: true, keyboard: 230, viewport: 390, bottom: 160 },
  { os: 'android', fullHeight: false, keyboard: 190, viewport: 200, bottom: 200 },
  { os: 'android', fullHeight: true, keyboard: 230, viewport: 160, bottom: 160 },
])(
  '$os sheet fits above a $keyboard px keyboard (full height: $fullHeight)',
  async ({ os, fullHeight, keyboard, viewport, bottom }) => {
    document.documentElement.dataset.tauriOs = os;
    const screen = await render(Harness, { fullHeight });
    const dialog = screen.getByRole('dialog', { name: 'Options' });
    await expect.element(dialog).toBeVisible();

    await page.viewport(844, viewport);
    document.documentElement.style.setProperty('--keyboard-height', `${keyboard}px`);

    const rect = dialog.element().getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeCloseTo(bottom);
  }
);

test.each([
  { left: 44, right: 0, minLeft: 44, maxRight: 844 },
  { left: 0, right: 44, minLeft: 0, maxRight: 800 },
])('sheet input clears safe areas $left / $right', async ({ left, right, minLeft, maxRight }) => {
  document.documentElement.style.setProperty('--safe-area-inset-left', `${left}px`);
  document.documentElement.style.setProperty('--safe-area-inset-right', `${right}px`);
  const screen = await render(Harness);
  await expect.element(screen.getByRole('dialog', { name: 'Options' })).toBeVisible();

  const input = screen.getByRole('textbox', { name: 'Filter' }).element().getBoundingClientRect();
  expect(input.left).toBeGreaterThanOrEqual(minLeft);
  expect(input.right).toBeLessThanOrEqual(maxRight);
});

test.each([
  { keyboard: 0, fullHeight: false, lastBottom: 369 },
  { keyboard: 0, fullHeight: true, lastBottom: 369 },
  { keyboard: 190, fullHeight: false, lastBottom: 200 },
  { keyboard: 230, fullHeight: true, lastBottom: 160 },
])(
  'last option scrolls clear of the home indicator and $keyboard px keyboard (full height: $fullHeight)',
  async ({ keyboard, fullHeight, lastBottom }) => {
    const screen = await render(Harness, { fullHeight });
    const dialog = screen.getByRole('dialog', { name: 'Options' });
    await expect.element(dialog).toBeVisible();
    document.documentElement.style.setProperty('--keyboard-height', `${keyboard}px`);
    const body = dialog.element().querySelector('.sheet-body') as HTMLElement;
    body.scrollTop = body.scrollHeight;

    const last = screen
      .getByRole('button', { name: 'Option 12', exact: true })
      .element()
      .getBoundingClientRect();
    expect(last.top).toBeGreaterThanOrEqual(dialog.element().getBoundingClientRect().top);
    expect(last.bottom).toBeLessThanOrEqual(lastBottom);
  }
);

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

test('an upward swipe grows an expandable sheet without lifting it off the bottom edge', async () => {
  const screen = await render(Harness, { expandable: true });
  const dialog = screen.getByRole('dialog', { name: 'Options' });
  await expect.element(dialog).toBeVisible();
  const option = screen.getByRole('button', { name: 'Option 1', exact: true }).element();
  const at = (clientY: number) => [
    new Touch({ identifier: 1, target: option, clientX: 100, clientY }),
  ];
  const bottom = dialog.element().getBoundingClientRect().bottom;

  option.dispatchEvent(new TouchEvent('touchstart', { touches: at(300), bubbles: true }));
  option.dispatchEvent(
    new TouchEvent('touchmove', { touches: at(-400), bubbles: true, cancelable: true })
  );
  await expect.poll(() => dialog.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  expect(dialog.element().getBoundingClientRect().bottom).toBeCloseTo(bottom, 0);
  option.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
});

test('an upward swipe follows the finger without resizing the sheet on every move', async () => {
  await page.viewport(414, 800);
  const screen = await render(Harness, { expandable: true });
  const dialog = screen.getByRole('dialog', { name: 'Options' });
  await expect.element(dialog).toBeVisible();
  const option = screen.getByRole('button', { name: 'Option 1', exact: true }).element();
  const at = (clientY: number) => [
    new Touch({ identifier: 1, target: option, clientX: 100, clientY }),
  ];
  const sheet = dialog.element() as HTMLElement;
  const startTop = sheet.getBoundingClientRect().top;

  option.dispatchEvent(new TouchEvent('touchstart', { touches: at(300), bubbles: true }));
  option.dispatchEvent(
    new TouchEvent('touchmove', { touches: at(290), bubbles: true, cancelable: true })
  );
  await expect.poll(() => sheet.getBoundingClientRect().top).toBeCloseTo(startTop - 10, 0);
  const height = sheet.offsetHeight;
  option.dispatchEvent(
    new TouchEvent('touchmove', { touches: at(270), bubbles: true, cancelable: true })
  );

  await expect.poll(() => sheet.getBoundingClientRect().top).toBeCloseTo(startTop - 30, 0);
  expect(sheet.offsetHeight).toBe(height);
  option.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
});

function touchSwipe(target: Element, x: number, fromY: number, toY: number): void {
  const at = (clientY: number) => [new Touch({ identifier: 1, target, clientX: x, clientY })];
  target.dispatchEvent(new TouchEvent('touchstart', { touches: at(fromY), bubbles: true }));
  for (let y = fromY + 20; y <= toY; y += 20) {
    target.dispatchEvent(
      new TouchEvent('touchmove', { touches: at(y), bubbles: true, cancelable: true })
    );
  }
  target.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
}

test('swiping down far enough on the sheet content closes it', async () => {
  await page.viewport(412, 915);
  const onOpenChange = vi.fn();
  const screen = await render(Harness, { onOpenChange });
  await expect.element(screen.getByRole('dialog', { name: 'Options' })).toBeVisible();
  const option = screen.getByRole('button', { name: 'Option 1', exact: true }).element();

  touchSwipe(option, 100, 400, 800);

  await vi.waitFor(() => {
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

test('a short swipe down springs the sheet back instead of closing it', async () => {
  await page.viewport(412, 915);
  const onOpenChange = vi.fn();
  const screen = await render(Harness, { onOpenChange });
  const dialog = screen.getByRole('dialog', { name: 'Options' });
  await expect.element(dialog).toBeVisible();
  const option = screen.getByRole('button', { name: 'Option 1', exact: true }).element();
  const top = dialog.element().getBoundingClientRect().top;
  const at = (clientY: number) => [
    new Touch({ identifier: 1, target: option, clientX: 100, clientY }),
  ];

  option.dispatchEvent(new TouchEvent('touchstart', { touches: at(400), bubbles: true }));
  // Velocity comes from event timestamps, so the finger must really move slowly to stay below the flick speed.
  await new Promise((resolve) => setTimeout(resolve, 200));
  option.dispatchEvent(
    new TouchEvent('touchmove', { touches: at(420), bubbles: true, cancelable: true })
  );
  option.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));

  await expect.poll(() => dialog.element().getBoundingClientRect().top).toBeCloseTo(top, 0);
  expect(onOpenChange).not.toHaveBeenCalled();
});

test('the sheet follows the finger down and slides out once let go', async () => {
  await page.viewport(412, 915);
  const onOpenChange = vi.fn();
  const screen = await render(Harness, { onOpenChange });
  const dialog = screen.getByRole('dialog', { name: 'Options' });
  await expect.element(dialog).toBeVisible();
  const option = screen.getByRole('button', { name: 'Option 1', exact: true }).element();
  const at = (clientY: number) => [
    new Touch({ identifier: 1, target: option, clientX: 100, clientY }),
  ];
  const top = dialog.element().getBoundingClientRect().top;

  option.dispatchEvent(new TouchEvent('touchstart', { touches: at(400), bubbles: true }));
  for (let y = 420; y <= 600; y += 20) {
    option.dispatchEvent(
      new TouchEvent('touchmove', { touches: at(y), bubbles: true, cancelable: true })
    );
  }
  await expect.poll(() => dialog.element().getBoundingClientRect().top).toBeCloseTo(top + 200, 0);

  option.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
  await vi.waitFor(() => {
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
