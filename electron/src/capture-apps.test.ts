import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CaptureAppMonitor, isCaptureApp, parseTasklist } from './capture-apps';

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

test.each(['obsidian', 'jobs', 'chrome.exe', 'obs-helper', ''])('ignores %s', (name) => {
  expect(isCaptureApp(name)).toBe(false);
});

test('reads image names from tasklist csv output', () => {
  const output =
    '"obs64.exe","1234","Console","1","200,000 K"\r\n"explorer.exe","8","Console","1","1 K"\r\n';
  expect(parseTasklist(output)).toEqual(['obs64.exe', 'explorer.exe']);
});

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

test('reports a capture app that is already running when watching starts', async () => {
  const { monitor: watcher, onChange } = monitor(() => Promise.resolve(['obs']));
  watcher.watch(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(onChange.mock.calls).toEqual([[true]]);
  watcher.watch(false);
});

test('stops polling and forgets the result when watching ends', async () => {
  const list = vi.fn(() => Promise.resolve(['obs']));
  const { monitor: watcher, onChange } = monitor(list);
  watcher.watch(true);
  await vi.advanceTimersByTimeAsync(0);
  watcher.watch(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(list).toHaveBeenCalledTimes(1);

  watcher.watch(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(onChange.mock.calls).toEqual([[true], [true]]);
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
