import { isTauri } from '@tauri-apps/api/core';

import { isElectron } from './electron.js';

let requested: Promise<boolean> | undefined;

export function keepStorage(): Promise<boolean> {
  requested ??= request();
  return requested;
}

async function request(): Promise<boolean> {
  if (isTauri()) return true;
  const storage = globalThis.navigator.storage as StorageManager | undefined;
  if (storage?.persist === undefined) return false;
  try {
    if (await storage.persisted()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

export type StorageDegradation = 'not-persistent' | 'low-space';

const LOW_SPACE_RATIO = 0.9;

export async function storageDegradation(): Promise<StorageDegradation | null> {
  if (isTauri() || isElectron()) return null;
  const storage = globalThis.navigator.storage as StorageManager | undefined;
  if (storage?.persisted === undefined) return null;
  try {
    await keepStorage();
    if (!(await storage.persisted())) return 'not-persistent';
    const { usage, quota } = await storage.estimate();
    if (
      usage !== undefined &&
      quota !== undefined &&
      quota > 0 &&
      usage / quota > LOW_SPACE_RATIO
    ) {
      return 'low-space';
    }
  } catch {
    return null;
  }
  return null;
}
