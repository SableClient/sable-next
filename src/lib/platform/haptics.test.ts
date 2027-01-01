import { afterEach, expect, test, vi } from 'vitest';
import { hapticFeedback } from './haptics';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

test('unsupported browsers and rejected vibration do not interrupt gestures', () => {
  vi.stubGlobal('navigator', {});
  expect(() => {
    hapticFeedback();
  }).not.toThrow();
  vi.stubGlobal('navigator', {
    vibrate: () => {
      throw new Error('denied');
    },
  });
  expect(() => {
    hapticFeedback();
  }).not.toThrow();
});
