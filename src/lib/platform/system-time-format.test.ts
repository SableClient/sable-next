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

test('an invalid locale falls back to the runtime locale', () => {
  expect(intlTimeFormat('not a locale')).toEqual(intlTimeFormat());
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

test('without the OS it uses the browser locale', () => {
  expect(resolveTimeFormat(null)).toEqual(intlTimeFormat());
});

test('reads the OS once asked and keeps the result', async () => {
  window.__sableAndroidTimeFormat = { is24HourFormat: () => true, firstDayOfWeek: () => 1 };
  const { refreshSystemTimeFormat, systemTimeFormat } =
    await import('./system-time-format.svelte.js');

  systemTimeFormat();
  await refreshSystemTimeFormat();

  expect(systemTimeFormat()).toEqual({ hour12: false, firstDay: 1 });
});

test('a failing OS read leaves the browser locale in place', async () => {
  window.__sableAndroidTimeFormat = {
    is24HourFormat: () => {
      throw new Error('gone');
    },
    firstDayOfWeek: () => 1,
  };
  vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  const { refreshSystemTimeFormat, systemTimeFormat } =
    await import('./system-time-format.svelte.js');

  await refreshSystemTimeFormat();

  expect(systemTimeFormat()).toEqual(intlTimeFormat());
});
