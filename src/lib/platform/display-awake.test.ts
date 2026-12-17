// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import { holdDisplayAwake } from './display-awake';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'wakeLock');
});

function stubWakeLock() {
  const sentinels: { release: ReturnType<typeof vi.fn>; fire: () => void }[] = [];
  const request = vi.fn(() => {
    const listeners: (() => void)[] = [];
    const sentinel = {
      release: vi.fn(() => Promise.resolve()),
      addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
      fire: () => {
        listeners.forEach((listener) => {
          listener();
        });
      },
    };
    sentinels.push(sentinel);
    return Promise.resolve(sentinel);
  });
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  return { request, sentinels };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('asks the electron shell to hold and release the display', () => {
  const keepDisplayAwake = vi.fn();
  vi.stubGlobal('sableElectron', { keepDisplayAwake });
  const release = holdDisplayAwake();
  release();
  expect(keepDisplayAwake.mock.calls).toEqual([[true], [false]]);
});

test('requests a screen wake lock and releases it', async () => {
  const { request, sentinels } = stubWakeLock();
  const release = holdDisplayAwake();
  await settle();
  expect(request).toHaveBeenCalledWith('screen');
  release();
  expect(sentinels[0]?.release).toHaveBeenCalledOnce();
});

test('asks again when the page becomes visible after the lock was dropped', async () => {
  const { request, sentinels } = stubWakeLock();
  const release = holdDisplayAwake();
  await settle();
  sentinels[0]?.fire();
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  release();
});

test('releases a lock that arrives after the call ended', async () => {
  const { sentinels } = stubWakeLock();
  const release = holdDisplayAwake();
  release();
  await settle();
  expect(sentinels[0]?.release).toHaveBeenCalledOnce();
});

test('does nothing without a wake lock', () => {
  Reflect.deleteProperty(navigator, 'wakeLock');
  expect(() => {
    holdDisplayAwake()();
  }).not.toThrow();
});
