import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  checkPermissions,
  clearWatch,
  getCurrentPosition,
  requestPermissions,
  watchPosition,
  type Position,
} from '@tauri-apps/plugin-geolocation';

import { isNativeMobile } from './os';

export type Fix = { latitude: number; longitude: number };

export type MeasuredFix = Fix & { accuracy: number; timestamp: number };

export type WatchFailure = 'denied' | 'unavailable';

export type FixResult =
  | { kind: 'fix'; fix: Fix }
  | { kind: 'denied' }
  | { kind: 'unavailable' }
  | { kind: 'unsupported' };

export function locates(): boolean {
  if (isTauri()) return isNativeMobile();
  return typeof navigator !== 'undefined' && 'geolocation' in navigator;
}

export function locationOffered(): Promise<boolean> {
  if (!isNativeMobile()) return Promise.resolve(locates());
  return invoke<boolean>('has_geolocation').catch((error: unknown) => {
    console.debug('[sable location] geolocation availability unknown', error);
    return false;
  });
}

async function nativeGranted(): Promise<boolean> {
  let status = await checkPermissions();
  if (status.location === 'prompt' || status.location === 'prompt-with-rationale') {
    status = await requestPermissions(['location']);
  }
  return status.location === 'granted';
}

async function nativeFix(timeoutMs: number): Promise<FixResult> {
  try {
    if (!(await nativeGranted())) return { kind: 'denied' };

    const { coords } = await getCurrentPosition({
      timeout: timeoutMs,
      enableHighAccuracy: true,
      maximumAge: 0,
    });
    return {
      kind: 'fix',
      fix: { latitude: coords.latitude, longitude: coords.longitude },
    };
  } catch (error) {
    console.debug('[sable location] the native fix failed', error);
    return { kind: 'unavailable' };
  }
}

function webFix(timeoutMs: number): Promise<FixResult> {
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        resolve({
          kind: 'fix',
          fix: {
            latitude: coords.latitude,
            longitude: coords.longitude,
          },
        });
      },
      (error) => {
        resolve({ kind: error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable' });
      },
      { timeout: timeoutMs, enableHighAccuracy: true }
    );
  });
}

export function currentFix(timeoutMs = 10_000): Promise<FixResult> {
  if (isNativeMobile()) return nativeFix(timeoutMs);
  if (!locates()) return Promise.resolve({ kind: 'unsupported' });

  return webFix(timeoutMs);
}

/** The Android plugin takes `timeout` as the interval between positions. */
const WATCH_INTERVAL_MS = 10_000;

function measured({ coords, timestamp }: Position): MeasuredFix {
  const { latitude, longitude, accuracy } = coords;
  return { latitude, longitude, accuracy, timestamp };
}

function watchNative(
  onFix: (fix: MeasuredFix) => void,
  onFailed: (failure: WatchFailure) => void
): () => void {
  let stopped = false;
  const open = async (): Promise<number | null> => {
    if (!(await nativeGranted())) {
      if (!stopped) onFailed('denied');
      return null;
    }
    if (stopped) return null;
    return watchPosition(
      { enableHighAccuracy: true, timeout: WATCH_INTERVAL_MS, maximumAge: 0 },
      (position, error) => {
        if (stopped) return;
        // iOS reports an invalid position with a negative accuracy.
        if (position && position.coords.accuracy >= 0) onFix(measured(position));
        else console.debug('[sable location] no native position', error);
      }
    );
  };
  const watch = open().catch((error: unknown) => {
    console.debug('[sable location] the native watch failed', error);
    if (!stopped) onFailed('unavailable');
    return null;
  });
  return () => {
    stopped = true;
    watch
      .then((id) => (id === null ? undefined : clearWatch(id)))
      .catch((error: unknown) => {
        console.debug('[sable location] the native watch was not cleared', error);
      });
  };
}

/** Follows the device precisely until the returned function is called. `onFailed` ends it. */
export function watchFixes(
  onFix: (fix: MeasuredFix) => void,
  onFailed: (failure: WatchFailure) => void
): () => void {
  if (isNativeMobile()) return watchNative(onFix, onFailed);
  const id = navigator.geolocation.watchPosition(
    (position) => {
      onFix(measured(position));
    },
    (error) => {
      // Any other error is one missed position, and the watch goes on.
      if (error.code === error.PERMISSION_DENIED) onFailed('denied');
      else console.debug('[sable location] no position', error);
    },
    { enableHighAccuracy: true, maximumAge: 0 }
  );
  return () => {
    navigator.geolocation.clearWatch(id);
  };
}
