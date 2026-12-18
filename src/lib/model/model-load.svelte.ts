import { isIos } from '#lib/platform/os.js';

import { fetchModel, loadModel } from './model.js';

let failure = $state<string | null>(null);

export function modelLoadFailed(): boolean {
  return failure !== null;
}

export function modelLoadFailure(): string | null {
  return failure;
}

export async function loadModelForApp(): Promise<void> {
  try {
    // iOS 15 may fail to stream the wasm from tauri:// (#2588).
    await loadModel(isIos() ? async () => (await fetchModel()).arrayBuffer() : undefined);
    failure = null;
  } catch (error) {
    failure = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw error;
  }
}
