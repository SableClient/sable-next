import { expect, test, vi } from 'vitest';

const native = vi.hoisted(() => ({
  systemTimeFormat: vi.fn(() => ({ hour12: false, firstDay: 1 })),
}));
vi.mock('electron', () => ({ app: { getSystemLocale: () => 'en-US' } }));
vi.mock('node:module', () => ({ createRequire: () => () => native }));

import {
  forgetSystemTimeFormat,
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

test('turns a POSIX locale into a language tag', () => {
  expect(posixLocaleTag('en_GB.UTF-8')).toBe('en-GB');
  expect(posixLocaleTag('sr_RS@latin')).toBe('sr-RS');
  expect(posixLocaleTag('C.UTF-8')).toBe(null);
  expect(posixLocaleTag(undefined)).toBe(null);
});

test.runIf(process.platform === 'darwin')(
  'reads the OS once until it reports a change',
  async () => {
    expect(await systemTimeFormat()).toEqual({ locale: 'en-US', hour12: false, firstDay: 1 });
    await systemTimeFormat();
    expect(native.systemTimeFormat).toHaveBeenCalledTimes(1);

    forgetSystemTimeFormat();
    await systemTimeFormat();
    expect(native.systemTimeFormat).toHaveBeenCalledTimes(2);
  }
);
