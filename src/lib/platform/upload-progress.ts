import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow, ProgressBarStatus } from '@tauri-apps/api/window';

import type { UploadsView } from '#src/generated/protocol';

import { electronBridge } from './electron';
import { isNativeMobile } from './os';

export type TaskbarProgress = { state: 'none' } | { state: 'normal' | 'error'; fraction: number };

const ERROR_SHOWN_MS = 3000;

export class UploadProgress {
  readonly #push: (progress: TaskbarProgress) => void;
  #latest: TaskbarProgress = { state: 'none' };
  #errorTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(push: (progress: TaskbarProgress) => void) {
    this.#push = push;
  }

  report({ loaded, total, failed }: UploadsView): void {
    const fraction = total > 0 ? Math.min(1, loaded / total) : null;
    this.#latest = fraction === null ? { state: 'none' } : { state: 'normal', fraction };
    if (failed) {
      clearTimeout(this.#errorTimer);
      this.#errorTimer = setTimeout(() => {
        this.#errorTimer = undefined;
        this.#push(this.#latest);
      }, ERROR_SHOWN_MS);
      this.#push({ state: 'error', fraction: fraction ?? 1 });
    } else if (this.#errorTimer === undefined) {
      this.#push(this.#latest);
    }
  }
}

async function pushToShell(progress: TaskbarProgress): Promise<void> {
  const electron = electronBridge();
  if (electron) {
    electron.setTaskbarProgress(
      progress.state === 'none' ? -1 : progress.fraction,
      progress.state === 'error' ? 'error' : 'normal'
    );
    return;
  }
  if (!isTauri() || isNativeMobile()) return;
  await getCurrentWindow().setProgressBar(
    progress.state === 'none'
      ? { status: ProgressBarStatus.None }
      : {
          status: progress.state === 'error' ? ProgressBarStatus.Error : ProgressBarStatus.Normal,
          progress: Math.round(progress.fraction * 100),
        }
  );
}

export const uploadProgress = new UploadProgress((progress) => {
  void pushToShell(progress).catch((error: unknown) => {
    console.debug('[sable window] upload progress not shown', error);
  });
});
