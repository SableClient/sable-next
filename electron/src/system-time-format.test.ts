import { expect, test, vi } from 'vitest';

const native = vi.hoisted(() => ({
  systemTimeFormat: vi.fn(() => ({ hour12: false, firstDay: 1 })),
}));
vi.mock('electron', () => ({ app: { getSystemLocale: () => 'en-US' } }));
vi.mock('node:module', () => ({ createRequire: () => () => native }));

import { patternUses12Hour, windowsTimeFormat } from './system-time-format';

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
