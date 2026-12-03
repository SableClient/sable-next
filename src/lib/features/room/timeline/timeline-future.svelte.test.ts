import { expect, test, vi } from 'vitest';
import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import type { TimelineItemView } from '#src/generated/protocol';
import { TimelineFuture } from './timeline-future.svelte.js';

function fixture(load = vi.fn(() => Promise.resolve(true))) {
  const timeline = { items: [], error: null } as unknown as RoomTimeline;
  const future = new TimelineFuture(() => timeline, load);
  return { timeline, future, load };
}

test('coalesces requests while a forward page is pending', async () => {
  const pending = Promise.withResolvers<boolean>();
  const { future, load } = fixture(vi.fn(() => pending.promise));
  const first = future.request();
  expect(future.request()).toBe(first);
  expect(future.pending).toBe(true);
  pending.resolve(true);
  await first;
  expect(load).toHaveBeenCalledTimes(1);
  expect(future.pending).toBe(false);
});

test('a page that adds nothing keeps paging until the end', async () => {
  const { timeline, future, load } = fixture(vi.fn(() => Promise.resolve(false)));
  load
    .mockImplementationOnce(() => Promise.resolve(false))
    .mockImplementationOnce(() => {
      timeline.items = [{ id: 'new', event_id: '$new' } as TimelineItemView];
      return Promise.resolve(false);
    });
  await future.request();
  expect(load).toHaveBeenCalledTimes(2);

  load.mockClear();
  load.mockImplementation(() => Promise.resolve(false));
  await future.request();
  expect(load).toHaveBeenCalledTimes(10);
  expect(future.canRefill()).toBe(false);
});

test('an automatic page waits for new items and interaction can still retry', async () => {
  const { future, load } = fixture();
  for (let i = 0; i < 4; i++) await future.request();
  expect(load).toHaveBeenCalledTimes(1);
  expect(future.canRefill()).toBe(false);
  await future.request(true);
  expect(load).toHaveBeenCalledTimes(2);
});

test('raw progress continues paging even when events are hidden', async () => {
  const { timeline, future, load } = fixture();
  for (let i = 0; i < 10; i++) {
    timeline.items = [
      ...timeline.items,
      {
        id: String(i),
        event_id: `$${i}`,
        content: { kind: 'redacted', reason: null },
      } as TimelineItemView,
    ];
    await future.request();
  }
  expect(load).toHaveBeenCalledTimes(10);
});

test('a failed page pauses automatic loading until the reader retries', async () => {
  const { future, load } = fixture(vi.fn(() => Promise.resolve(true)));
  load.mockRejectedValueOnce(new Error('offline'));
  await expect(future.request()).rejects.toThrow('offline');
  expect(future.failed).toBe(true);
  await future.request();
  expect(load).toHaveBeenCalledTimes(1);
  await future.request(true);
  expect(future.failed).toBe(false);
  expect(load).toHaveBeenCalledTimes(2);
});

test('a stale page cannot clear the next navigation pending state', async () => {
  const old = Promise.withResolvers<boolean>();
  const next = Promise.withResolvers<boolean>();
  const { future } = fixture(
    vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
  );
  const first = future.request();
  await Promise.resolve();
  future.reset();
  const second = future.request();
  old.resolve(true);
  await first;
  expect(future.pending).toBe(true);
  next.resolve(true);
  await second;
  expect(future.pending).toBe(false);
});

test('navigation cancels a queued page before it can load the next room', async () => {
  const { future, load } = fixture();
  const queued = future.request();
  future.reset();
  await queued;
  expect(load).not.toHaveBeenCalled();
});
