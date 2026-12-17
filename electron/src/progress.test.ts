import { expect, test } from 'vitest';
import { parseTaskbarProgress } from './progress';

test('accepts fractions, clears on a negative value', () => {
  expect(parseTaskbarProgress(0.5, 'normal')).toEqual({ progress: 0.5, mode: 'normal' });
  expect(parseTaskbarProgress(1, 'error')).toEqual({ progress: 1, mode: 'error' });
  expect(parseTaskbarProgress(-3, 'normal')).toEqual({ progress: -1, mode: 'normal' });
});

test('rejects values Electron would read as indeterminate or garbage', () => {
  expect(parseTaskbarProgress(2, 'normal')).toBeNull();
  expect(parseTaskbarProgress(Number.NaN, 'normal')).toBeNull();
  expect(parseTaskbarProgress('0.5', 'normal')).toBeNull();
  expect(parseTaskbarProgress(0.5, 'paused')).toBeNull();
});
