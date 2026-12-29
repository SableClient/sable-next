import { afterEach, expect, test, vi } from 'vitest';

import { titleBarKind, watchMaximized } from './window-decorations.js';

function installElectron(platform: string, maximized = false) {
  const unsubscribe = vi.fn();
  (globalThis as { sableElectron?: unknown }).sableElectron = {
    platform,
    isWindowMaximized: () => Promise.resolve(maximized),
    onWindowMaximized: () => unsubscribe,
  };
  return unsubscribe;
}

afterEach(() => {
  delete (globalThis as { sableElectron?: unknown }).sableElectron;
});

test.each([
  ['darwin', 'mac'],
  ['win32', 'desktop'],
  ['linux', 'desktop'],
])('Electron on %s draws the %s title bar', (platform, kind) => {
  installElectron(platform);

  expect(titleBarKind(true)).toBe(kind);
  expect(titleBarKind(false)).toBeNull();
});

test('without the overlay the title bar follows the custom-title-bar setting', () => {
  installElectron('win32');
  expect(titleBarKind(true, false)).toBe('desktop');
  expect(titleBarKind(false, false)).toBeNull();
});

test('an Electron window reports its maximised state and stops listening', async () => {
  const unsubscribe = installElectron('linux', true);
  const changed = vi.fn();

  const stop = await watchMaximized(changed);
  stop();

  expect(changed).toHaveBeenCalledWith(true);
  expect(unsubscribe).toHaveBeenCalledOnce();
});
