import { afterEach, expect, test, vi } from 'vitest';

import { ToastStore } from './toasts.svelte.js';

afterEach(() => {
  vi.useRealTimers();
});

test('an undo toast runs its close callback when it expires', () => {
  vi.useFakeTimers();
  const toasts = new ToastStore();
  const onUndo = vi.fn();
  const onClose = vi.fn();

  toasts.undoable('Marked General as read', { label: 'Undo', onUndo, onClose });
  vi.advanceTimersByTime(8_000);

  expect(toasts.items).toEqual([]);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onUndo).not.toHaveBeenCalled();
});

test('undo skips the close callback', () => {
  const toasts = new ToastStore();
  const onUndo = vi.fn();
  const onClose = vi.fn();

  toasts.undoable('Marked General as read', { label: 'Undo', onUndo, onClose });
  toasts.items[0]?.action?.run();

  expect(toasts.items).toEqual([]);
  expect(onUndo).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

test('a held toast outlives its timeout until released', () => {
  vi.useFakeTimers();
  const toasts = new ToastStore();
  const id = toasts.undoable('Marked General as read', { label: 'Undo', onUndo: vi.fn() });

  toasts.hold(id);
  vi.advanceTimersByTime(20_000);
  expect(toasts.items).toHaveLength(1);

  toasts.release(id);
  vi.advanceTimersByTime(8_000);
  expect(toasts.items).toEqual([]);
});

test('slow work shows a busy toast until it ends', async () => {
  vi.useFakeTimers();
  const store = new ToastStore();
  const work = Promise.withResolvers<string>();
  const running = store.during('Copying', () => work.promise);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(store.items).toEqual([{ id: 1, message: 'Copying', tone: 'info', busy: true }]);
  work.resolve('done');
  await expect(running).resolves.toBe('done');
  expect(store.items).toEqual([]);
});

test('failed work still clears its busy toast', async () => {
  vi.useFakeTimers();
  const store = new ToastStore();
  const work = Promise.withResolvers<undefined>();
  const running = store.during('Copying', () => work.promise);
  await vi.advanceTimersByTimeAsync(1_000);
  work.reject(new Error('denied'));
  await expect(running).rejects.toThrow('denied');
  expect(store.items).toEqual([]);
});
