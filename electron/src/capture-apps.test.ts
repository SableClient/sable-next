import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CaptureAppMonitor, isCaptureApp } from './capture-apps';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test.each(['obs64.exe', 'OBS', 'Streamlabs Desktop', 'XSplit.Core.exe', ' obs '])(
  'recognises %s as a capture app',
  (name) => {
    expect(isCaptureApp(name)).toBe(true);
  }
);

function monitor(names: () => Promise<string[]>) {
  const onChange = vi.fn();
  return { onChange, monitor: new CaptureAppMonitor(names, onChange, 1000) };
}

test('reports a capture app that appears and disappears, once per change', async () => {
  let names = ['chrome'];
  const { monitor: watcher, onChange } = monitor(() => Promise.resolve(names));
  watcher.watch(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(onChange).not.toHaveBeenCalled();

  names = ['chrome', 'obs64.exe'];
  await vi.advanceTimersByTimeAsync(1000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(onChange.mock.calls).toEqual([[true]]);

  names = ['chrome'];
  await vi.advanceTimersByTimeAsync(1000);
  expect(onChange.mock.calls).toEqual([[true], [false]]);
  watcher.watch(false);
});

test('does not start a second poll while one is pending', async () => {
  let release: (names: string[]) => void = () => {};
  const list = vi.fn(
    () =>
      new Promise<string[]>((resolve) => {
        release = resolve;
      })
  );
  const { monitor: watcher } = monitor(list);
  watcher.watch(true);
  await vi.advanceTimersByTimeAsync(3000);
  expect(list).toHaveBeenCalledTimes(1);
  release([]);
  watcher.watch(false);
});

test('treats a failing process list as no capture app', async () => {
  let fail = false;
  const { monitor: watcher, onChange } = monitor(() =>
    fail ? Promise.reject(new Error('no ps')) : Promise.resolve(['obs'])
  );
  watcher.watch(true);
  await vi.advanceTimersByTimeAsync(0);
  fail = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(onChange.mock.calls).toEqual([[true], [false]]);
  watcher.watch(false);
});
