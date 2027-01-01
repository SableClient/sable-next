// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { windowActivity } from './window-activity.js';

let focused = true;
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  focused = true;
  visibility = 'visible';
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function track(activity: 'active' | 'visible' = 'active'): { seen: boolean[]; stop: () => void } {
  const seen: boolean[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      seen.push(windowActivity[activity]);
    });
  });
  flushSync();
  return { seen, stop };
}

test('goes inactive on blur and active again on focus', () => {
  const { seen, stop } = track();

  focused = false;
  window.dispatchEvent(new Event('blur'));
  flushSync();
  focused = true;
  window.dispatchEvent(new Event('focus'));
  flushSync();

  expect(seen).toEqual([true, false, true]);
  stop();
});

test('goes invisible when a PWA page is hidden or frozen', () => {
  const { seen, stop } = track('visible');

  window.dispatchEvent(new Event('pagehide'));
  flushSync();
  window.dispatchEvent(new Event('pageshow'));
  flushSync();
  document.dispatchEvent(new Event('freeze'));
  flushSync();
  document.dispatchEvent(new Event('resume'));
  flushSync();

  expect(seen).toEqual([true, false, true, false, true]);
  stop();
});

test('goes idle after five minutes without input and wakes on input', () => {
  vi.useFakeTimers();
  const seen: boolean[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      seen.push(windowActivity.idle);
    });
  });
  flushSync();

  vi.advanceTimersByTime(4 * 60_000);
  window.dispatchEvent(new Event('keydown'));
  vi.advanceTimersByTime(4 * 60_000);
  flushSync();
  expect(seen).toEqual([false]);

  vi.advanceTimersByTime(60_000);
  flushSync();
  window.dispatchEvent(new Event('pointermove'));
  flushSync();

  expect(seen).toEqual([false, true, false]);
  stop();
  vi.useRealTimers();
});
