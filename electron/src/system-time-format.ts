import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, systemPreferences } from 'electron';

import type { NativeTimeFormat } from '../../src/lib/platform/time-format-types';

const run = promisify(execFile);

/** True when an ICU (macOS) or Windows time pattern shows a 12-hour clock. Quoted text is literal. */
export function patternUses12Hour(pattern: string): boolean {
  return /[hK]/.test(pattern.replace(/'[^']*'/g, ''));
}

/** `LC_TIME`-style values such as `en_GB.UTF-8@euro`; `C` and `POSIX` name no region. */
export function posixLocaleTag(value: string | undefined): string | null {
  const name = value?.split(/[.@]/)[0];
  if (!name || name === 'C' || name === 'POSIX') return null;
  return name.replace(/_/g, '-');
}

/** A `reg export` of `HKCU\Control Panel\International`, where `iFirstDayOfWeek` counts from Monday. */
export function windowsTimeFormat(exported: string): NativeTimeFormat {
  const value = (name: string) => {
    const raw = new RegExp(`^"${name}"="((?:[^"\\\\]|\\\\.)*)"\\s*$`, 'm').exec(exported)?.[1];
    return raw?.replace(/\\(.)/g, '$1');
  };
  const pattern = value('sShortTime') ?? value('sTimeFormat');
  const firstDay = Number.parseInt(value('iFirstDayOfWeek') ?? '', 10);
  return {
    hour12: pattern === undefined ? null : patternUses12Hour(pattern),
    firstDay: firstDay >= 0 && firstDay <= 6 ? (firstDay + 1) % 7 : null,
  };
}

/** `AppleFirstWeekday` holds a 1-based weekday from Sunday per calendar. */
export function macFirstDay(firstWeekday: Record<string, unknown> | undefined): number | null {
  const day = firstWeekday?.gregorian;
  return typeof day === 'number' && day >= 1 && day <= 7 ? day - 1 : null;
}

function macTimeFormat(): NativeTimeFormat {
  const read = (key: string) => systemPreferences.getUserDefault(key, 'boolean');
  return {
    locale: app.getSystemLocale(),
    hour12: read('AppleICUForce24HourTime') ? false : read('AppleICUForce12HourTime') ? true : null,
    firstDay: macFirstDay(systemPreferences.getUserDefault('AppleFirstWeekday', 'dictionary')),
  };
}

// `reg export` writes UTF-16, where `reg query` prints in the console's OEM code page.
async function windowsRegistryFormat(): Promise<NativeTimeFormat> {
  const dir = await mkdtemp(join(tmpdir(), 'sable-intl-'));
  try {
    const file = join(dir, 'international.reg');
    await run('reg', ['export', 'HKCU\\Control Panel\\International', file, '/y'], {
      windowsHide: true,
    });
    return windowsTimeFormat((await readFile(file, 'utf16le')).replace(/^﻿/, ''));
  } catch (error) {
    console.warn('[sable time] regional settings unreadable', error);
    return {};
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function readSystemTimeFormat(): Promise<NativeTimeFormat> {
  switch (process.platform) {
    case 'darwin':
      return macTimeFormat();
    case 'win32':
      return { locale: app.getSystemLocale(), ...(await windowsRegistryFormat()) };
    default: {
      const { LC_ALL, LC_TIME, LANG } = process.env;
      return { locale: posixLocaleTag(LC_ALL || LC_TIME || LANG) ?? app.getSystemLocale() };
    }
  }
}

let cached: Promise<NativeTimeFormat> | null = null;

/** Read once, then again only after the OS reports a regional settings change. */
export function systemTimeFormat(): Promise<NativeTimeFormat> {
  cached ??= readSystemTimeFormat();
  return cached;
}

export function forgetSystemTimeFormat(): void {
  cached = null;
}
