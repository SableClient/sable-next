import { expect, test, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  app: { getSystemLocale: () => 'en-US' },
  systemPreferences: { getUserDefault: vi.fn((): unknown => undefined) },
}));
vi.mock('electron', () => electron);

import {
  forgetSystemTimeFormat,
  macFirstDay,
  patternUses12Hour,
  posixLocaleTag,
  systemTimeFormat,
  windowsTimeFormat,
} from './system-time-format';

test('reads the hour cycle from a time pattern', () => {
  expect(patternUses12Hour('h:mm tt')).toBe(true);
  expect(patternUses12Hour('HH:mm')).toBe(false);
  expect(patternUses12Hour("HH 'Uhr'")).toBe(false);
});

test('reads the Windows regional overrides from a reg export', () => {
  const exported = [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_CURRENT_USER\\Control Panel\\International]',
    '"Locale"="00000409"',
    '"iFirstDayOfWeek"="0"',
    '"sShortTime"="HH:mm"',
    '"sTimeFormat"="h:mm:ss tt"',
    '',
  ].join('\r\n');

  expect(windowsTimeFormat(exported)).toEqual({ hour12: false, firstDay: 1 });
  expect(windowsTimeFormat('"iFirstDayOfWeek"="6"')).toEqual({ hour12: null, firstDay: 0 });
  expect(windowsTimeFormat('"sShortTime"="HH\'\\"h\\"\'mm"')).toEqual({
    hour12: false,
    firstDay: null,
  });
});

test('reads the macOS first weekday', () => {
  expect(macFirstDay({ gregorian: 2 })).toBe(1);
  expect(macFirstDay({ gregorian: 1 })).toBe(0);
  expect(macFirstDay(undefined)).toBe(null);
});

test('turns a POSIX locale into a language tag', () => {
  expect(posixLocaleTag('en_GB.UTF-8')).toBe('en-GB');
  expect(posixLocaleTag('sr_RS@latin')).toBe('sr-RS');
  expect(posixLocaleTag('C.UTF-8')).toBe(null);
  expect(posixLocaleTag(undefined)).toBe(null);
});

test.runIf(process.platform === 'darwin')(
  'reads the OS once until it reports a change',
  async () => {
    const read = electron.systemPreferences.getUserDefault;
    await systemTimeFormat();
    await systemTimeFormat();
    const once = read.mock.calls.length;
    expect(once).toBeGreaterThan(0);

    forgetSystemTimeFormat();
    await systemTimeFormat();
    expect(read.mock.calls.length).toBe(once * 2);
  }
);
