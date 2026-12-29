// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import { intlTimeFormat, resolveTimeFormat } from './system-time-format.svelte.js';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

afterEach(() => {
  delete window.__sableAndroidTimeFormat;
  vi.resetModules();
});

test('derives the clock and week start from a regional locale', () => {
  expect(intlTimeFormat('en-US')).toEqual({ hour12: true, firstDay: 0 });
  expect(intlTimeFormat('en-GB')).toEqual({ hour12: false, firstDay: 1 });
  expect(intlTimeFormat('en-BR')).toEqual({ hour12: false, firstDay: 0 });
  expect(intlTimeFormat('en-US-u-hc-h23-fw-mon')).toEqual({ hour12: false, firstDay: 1 });
});

test('values the OS gave win over the locale', () => {
  expect(resolveTimeFormat({ locale: 'en-US', hour12: false, firstDay: 1 })).toEqual({
    hour12: false,
    firstDay: 1,
  });
});

test('fills what the OS left out from its regional locale', () => {
  expect(resolveTimeFormat({ locale: 'en-GB', hour12: true })).toEqual({
    hour12: true,
    firstDay: 1,
  });
  expect(resolveTimeFormat({ locale: 'en-US', firstDay: 1 })).toEqual({
    hour12: true,
    firstDay: 1,
  });
});
