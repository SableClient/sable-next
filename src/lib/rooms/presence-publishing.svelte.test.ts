// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import { trackPresence } from './presence-publishing.svelte.js';

const setPresence = vi.fn(() => Promise.resolve());
const setDeviceActivity = vi.fn(() => Promise.resolve());
const core = {
  status: 'ready',
  accountRevision: 1,
  session: { account_id: 'account' },
  rpc: { account: { setPresence, setDeviceActivity } },
} as unknown as CoreClient;

let focused = true;
let stop: () => void;

function windowEvent(name: string): void {
  window.dispatchEvent(new Event(name));
  flushSync();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  focused = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  preferences.pushInactiveTimeout = '5';
  stop = $effect.root(() => {
    trackPresence(core);
  });
  flushSync();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('a focus event that changes nothing neither delays presence nor rewrites activity', () => {
  vi.advanceTimersByTime(1500);
  windowEvent('focus');
  vi.advanceTimersByTime(500);

  expect(setPresence).toHaveBeenCalledOnce();
  expect(setDeviceActivity).toHaveBeenCalledOnce();
});

test('losing focus sends unavailable at once and reports the device inactive later', () => {
  vi.advanceTimersByTime(2000);
  focused = false;
  windowEvent('blur');
  vi.advanceTimersByTime(2000);

  expect(setPresence).toHaveBeenLastCalledWith(
    expect.objectContaining({ presence: 'unavailable' })
  );
  expect(setDeviceActivity).toHaveBeenLastCalledWith({ active: true });

  windowEvent('blur');
  vi.advanceTimersByTime(5 * 60_000 - 2000);
  expect(setDeviceActivity).toHaveBeenLastCalledWith({ active: false });
});
