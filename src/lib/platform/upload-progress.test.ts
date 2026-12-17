import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { UploadProgress, type TaskbarProgress } from './upload-progress';

let push: ReturnType<typeof vi.fn<(progress: TaskbarProgress) => void>>;
let progress: UploadProgress;

beforeEach(() => {
  vi.useFakeTimers();
  push = vi.fn();
  progress = new UploadProgress(push);
});

afterEach(() => {
  vi.useRealTimers();
});

test('shows the fraction of bytes uploaded', () => {
  progress.report({ loaded: 25, total: 100, failed: false });
  expect(push).toHaveBeenLastCalledWith({ state: 'normal', fraction: 0.25 });
});

test('clears when nothing is uploading', () => {
  progress.report({ loaded: 0, total: 0, failed: false });
  expect(push).toHaveBeenLastCalledWith({ state: 'none' });
});

test('flashes the error, then goes back to the current progress', () => {
  progress.report({ loaded: 50, total: 100, failed: true });
  expect(push).toHaveBeenLastCalledWith({ state: 'error', fraction: 0.5 });

  progress.report({ loaded: 80, total: 100, failed: false });
  expect(push).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(3000);
  expect(push).toHaveBeenLastCalledWith({ state: 'normal', fraction: 0.8 });
});

test('a failure with no other upload fills the bar', () => {
  progress.report({ loaded: 0, total: 0, failed: true });
  expect(push).toHaveBeenLastCalledWith({ state: 'error', fraction: 1 });
  vi.advanceTimersByTime(3000);
  expect(push).toHaveBeenLastCalledWith({ state: 'none' });
});
