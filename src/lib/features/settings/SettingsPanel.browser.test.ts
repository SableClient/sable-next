import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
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
import { preferences } from '#lib/settings/preferences.svelte.js';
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

function scroller(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.settings-scroll');
  if (!node) throw new Error('the settings page is not rendered');
  return node;
}

test('mobile: the page title opens a sheet that jumps to a section', async () => {
  const screen = await render(SettingsPanelHarness, { section: 'timeline', shallow: true });

  await userEvent.click(screen.getByRole('button', { name: 'Timeline', exact: true }));
  const sheet = screen.getByRole('dialog', { name: 'On this page: Timeline' });
  await userEvent.click(sheet.getByRole('button', { name: 'Members & pronouns' }));

  await expect.poll(() => sheet.elements().length).toBe(0);
  await expect
    .element(screen.getByRole('heading', { name: 'Members & pronouns' }))
    .toBeInViewport();
  expect(scroller().scrollTop).toBeGreaterThan(0);
});

test('mobile: tapping a setting toggles its switch beside the label', async () => {
  const screen = await render(SettingsPanelHarness, { section: 'timeline', shallow: true });
  const row = document.getElementById('hide-typing-indicators');
  if (!row) throw new Error('the row is not rendered');
  row.scrollIntoView();
  const toggle = screen.getByRole('switch', { name: 'Hide typing indicators' });
  const before = toggle.element().getAttribute('aria-checked');

  await userEvent.click(screen.getByText('Hide typing indicators', { exact: true }));
  await expect.poll(() => toggle.element().getAttribute('aria-checked')).not.toBe(before);

  const name = screen.getByText('Hide typing indicators', { exact: true }).element();
  const label = name.getBoundingClientRect();
  const control = toggle.element().getBoundingClientRect();
  expect(control.top).toBeLessThan(label.bottom);
  expect(control.left).toBeGreaterThan(label.right);
});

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
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(goto).not.toHaveBeenCalled();

  await swipeRight(page_, 40, 340);
  await expect.poll(() => goto.mock.calls.length).toBe(1);
  expect(goto.mock.calls[0][0]).toBe('/settings');
});

test('mobile: swiping the section list right closes settings', async () => {
  const screen = await render(SettingsPanelHarness, { section: null });
  const sections = screen.getByRole('navigation', { name: 'Settings sections' }).element();

  await swipeRight(sections, 40, 80, 60);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(goto).not.toHaveBeenCalled();

  await swipeRight(sections, 40, 340);
  await expect.poll(() => goto.mock.calls.length).toBe(1);
  expect(goto.mock.calls[0][0]).toBe('/rooms');
});

test('mobile: dragging a slider does not swipe the page away', async () => {
  const screen = await render(SettingsPanelHarness, { section: 'appearance', shallow: true });
  const slider = screen.getByRole('slider').first().element();
  slider.scrollIntoView();
  const box = slider.getBoundingClientRect();

  await swipeRight(slider, box.left + 4, box.right, 0, box.top + box.height / 2);
  await new Promise((resolve) => setTimeout(resolve, 400));

  expect(goto).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole('button', { name: 'Appearance', exact: true }))
    .toBeVisible();
});

function sampleOffsets(finished: () => boolean): Promise<number[]> {
  return new Promise((resolve) => {
    const offsets: number[] = [];
    const deadline = performance.now() + 5000;
    const sample = () => {
      const section = document.querySelector('.settings-content');
      offsets.push(section ? new DOMMatrix(getComputedStyle(section).transform).m41 : NaN);
      if (performance.now() < deadline && !finished()) requestAnimationFrame(sample);
      else resolve(offsets);
    };
    requestAnimationFrame(sample);
  });
}

function after(durationMs: number): () => boolean {
  const end = performance.now() + durationMs;
  return () => performance.now() >= end;
}

function slid(offsets: number[], from: number, width: number): boolean {
  return offsets.some((offset) => offset > from && offset < width - 1);
}

describe('with motion', () => {
  const original = preferences.reducedMotion;

  beforeEach(async () => {
    await commands.emulateReducedMotion('no-preference');
    preferences.reducedMotion = false;
  });

  afterEach(async () => {
    preferences.reducedMotion = original;
    await commands.emulateReducedMotion('reduce');
  });

  test('mobile: a settings section slides in over the list and the back arrow slides it out', async () => {
    const screen = await render(SettingsPanelHarness, { section: null, shallow: true });
    await expect
      .element(screen.getByRole('navigation', { name: 'Settings sections' }))
      .toBeVisible();

    const opening = sampleOffsets(after(600));
    await screen.rerender({ section: 'timeline' });
    expect(slid(await opening, 1, 412)).toBe(true);

    await expect
      .poll(() => document.querySelector('.settings-content')?.getAnimations().length)
      .toBe(0);
    const closing = sampleOffsets(() => goto.mock.calls.length > 0);
    await userEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    expect(slid(await closing, 1, 412)).toBe(true);
    expect(goto.mock.calls.at(-1)?.[0]).toBe('/settings');
  });

  test('mobile: a released swipe slides the section off instead of dropping it', async () => {
    const screen = await render(SettingsPanelHarness, { section: 'timeline', shallow: true });
    const section = screen.getByRole('region', { name: 'Timeline' }).element();
    await expect.poll(() => section.getAnimations().length).toBe(0);

    const sampling = sampleOffsets(() => goto.mock.calls.length > 0);
    await swipeRight(section, 40, 300);
    const offsets = await sampling;

    expect(offsets.some((offset) => offset > 300 && offset < 411)).toBe(true);
    expect(goto.mock.calls.at(-1)?.[0]).toBe('/settings');
  });
});
