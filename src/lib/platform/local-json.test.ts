// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import { readJson, readText, writeJson, writeText, removeLocalValue } from './local-json.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const parseNumber = (value: unknown): number => {
  if (typeof value !== 'number') throw new Error('not a number');
  return value;
};

test.each([null, undefined])('optional values tolerate unavailable storage (%s)', (storage) => {
  vi.stubGlobal('localStorage', storage);
  expect(readText('key')).toBeNull();
  expect(readJson('key', parseNumber, 7)).toBe(7);
  expect(() => {
    writeText('key', '1');
    writeJson('key', 1);
    removeLocalValue('key');
  }).not.toThrow();
});
