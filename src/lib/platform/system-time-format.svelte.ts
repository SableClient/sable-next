import { invoke } from '@tauri-apps/api/core';
import { on } from 'svelte/events';
import { createSubscriber } from 'svelte/reactivity';

import { electronBridge } from './electron.js';
import { isIos } from './os.js';
import type { NativeTimeFormat } from './time-format-types.js';

declare global {
  interface Window {
    __sableAndroidTimeFormat?: { is24HourFormat(): boolean; firstDayOfWeek(): number };
  }
}

interface SystemTimeFormat {
  hour12: boolean;
  /** 0 is Sunday. */
  firstDay: number;
}

interface LocaleInfo {
  getHourCycles?(): string[];
  hourCycles?: string[];
  getWeekInfo?(): { firstDay: number };
  weekInfo?: { firstDay: number };
}

function canonicalLocale(locale: string | undefined): string {
  try {
    const [canonical] = Intl.getCanonicalLocales(locale);
    if (canonical) return canonical;
  } catch {
    // An invalid tag from the OS falls back to the runtime's own locale.
  }
  return new Intl.DateTimeFormat().resolvedOptions().locale;
}

export function intlTimeFormat(locale?: string): SystemTimeFormat {
  const tag = canonicalLocale(locale);
  const info = new Intl.Locale(tag) as LocaleInfo;
  // DateTimeFormat drops a region it has no data for, such as en-BR, and with it the region's clock.
  const hourCycle =
    (info.getHourCycles?.() ?? info.hourCycles)?.[0] ??
    new Intl.DateTimeFormat(tag, { hour: 'numeric' }).resolvedOptions().hourCycle;
  // Firefox has neither, and Sunday was the old default.
  const firstDay = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay ?? 7;
  return { hour12: hourCycle === 'h11' || hourCycle === 'h12', firstDay: firstDay % 7 };
}

export function resolveTimeFormat(native: NativeTimeFormat | null): SystemTimeFormat {
  const fallback = intlTimeFormat(native?.locale ?? undefined);
  return {
    hour12: native?.hour12 ?? fallback.hour12,
    firstDay: native?.firstDay ?? fallback.firstDay,
  };
}

async function nativeTimeFormat(): Promise<NativeTimeFormat | null> {
  const android = window.__sableAndroidTimeFormat;
  if (android) return { hour12: !android.is24HourFormat(), firstDay: android.firstDayOfWeek() };
  const electron = electronBridge();
  if (electron) return electron.systemTimeFormat();
  if (isIos()) return invoke<NativeTimeFormat>('system_time_format');
  return null;
}

let format = $state<SystemTimeFormat>(intlTimeFormat());
let loaded = false;
let pending: Promise<void> | null = null;

async function read(): Promise<void> {
  let native: NativeTimeFormat | null = null;
  try {
    native = await nativeTimeFormat();
  } catch (error) {
    console.debug('[sable time] system time format unavailable', error);
  }
  const next = resolveTimeFormat(native);
  if (next.hour12 !== format.hour12 || next.firstDay !== format.firstDay) format = next;
}

/** Focus and visibility changes arrive together; one read serves both. */
export function refreshSystemTimeFormat(): Promise<void> {
  pending ??= read().finally(() => {
    pending = null;
  });
  return pending;
}

const watch = createSubscriber(() => {
  // Electron hears regional changes from the OS, where a reread can mean spawning reg.exe.
  const electron = electronBridge();
  if (electron) return electron.onSystemTimeFormatChanged(() => void read());
  const update = () => {
    if (document.visibilityState === 'visible') void refreshSystemTimeFormat();
  };
  const offs = [on(window, 'focus', update), on(document, 'visibilitychange', update)];
  return () => {
    for (const off of offs) off();
  };
});

/** The OS clock and week settings, or the browser locale's where the OS cannot be read. */
export function systemTimeFormat(): SystemTimeFormat {
  if (!loaded) {
    loaded = true;
    void refreshSystemTimeFormat();
  }
  watch();
  return format;
}
