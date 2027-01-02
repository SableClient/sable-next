import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { RoomTimeline } from '#lib/rooms/timeline.svelte.js';

import TimelineReadReceipt from './TimelineReadReceipt.svelte';
import { timelineItem } from '#lib/features/room/timeline/test-items.js';

const ROOM = '!room:example.org';

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

test.each(['thread', 'focused'] as const)('%s receipt scope is respected', async (kind) => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.mode = kind === 'thread' ? { kind, rootEventId: '$root' } : { kind, eventId: '$latest' };
  timeline.items = [timelineItem('latest')];
  const read = vi.fn().mockResolvedValue(undefined);
  const instance = render(TimelineReadReceipt, {
    props: { timeline, roomId: ROOM, visibleEventId: '$latest', onRead: read },
  });
  await tick();
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledTimes(kind === 'thread' ? 1 : 0);
  instance.unmount();
  vi.useRealTimers();
});

test('does not duplicate a read receipt while the first request is pending', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [timelineItem('latest')];
  const pending = deferred<undefined>();
  const read = vi.fn(() => pending.promise);
  const instance = render(TimelineReadReceipt, {
    props: {
      timeline,
      roomId: ROOM,
      visibleEventId: '$latest',
      onRead: read,
    },
  });

  await tick();
  await vi.advanceTimersByTimeAsync(500);
  timeline.items = [...timeline.items];
  await tick();
  await vi.advanceTimersByTimeAsync(500);

  expect(read).toHaveBeenCalledTimes(1);
  pending.resolve(undefined);
  instance.unmount();
  vi.useRealTimers();
});

test('a queued receipt is discarded when switching to focused history', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [timelineItem('latest')];
  const read = vi.fn().mockResolvedValue(undefined);
  const instance = render(TimelineReadReceipt, {
    props: { timeline, roomId: ROOM, visibleEventId: '$latest', onRead: read },
  });
  await tick();
  timeline.mode = { kind: 'focused', eventId: '$latest' };
  await tick();
  await vi.advanceTimersByTimeAsync(500);
  expect(read).not.toHaveBeenCalled();
  instance.unmount();
  vi.useRealTimers();
});

test('a focused timeline read to the live end sends a receipt', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.mode = { kind: 'focused', eventId: '$latest' };
  timeline.items = [timelineItem('latest')];
  const read = vi.fn().mockResolvedValue(undefined);
  const instance = render(TimelineReadReceipt, {
    props: { timeline, roomId: ROOM, visibleEventId: '$latest', atLatest: true, onRead: read },
  });
  await tick();
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledWith('$latest', ROOM);
  instance.unmount();
  vi.useRealTimers();
});

function itemWithId(id: string): TimelineItemView {
  return { ...timelineItem('latest'), id, event_id: `$${id}` };
}

test('a fast scroll across many rows sends one receipt for the newest', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b'), itemWithId('c')];
  const read = vi.fn(() => Promise.resolve(undefined));
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$a', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  props.visibleEventId = '$b';
  await tick();
  props.visibleEventId = '$c';
  await tick();

  expect(read).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(500);

  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith('$c', ROOM);

  instance.unmount();
  vi.useRealTimers();
});

test('waits for the current receipt before sending the newer one', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b')];
  const first = deferred<undefined>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(undefined);
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$a', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  await vi.advanceTimersByTimeAsync(500);
  props.visibleEventId = '$b';
  await tick();
  await vi.advanceTimersByTimeAsync(500);

  expect(read).toHaveBeenCalledTimes(1);
  first.resolve(undefined);
  await tick();

  expect(read).toHaveBeenNthCalledWith(2, '$b', ROOM);
  instance.unmount();
  vi.useRealTimers();
});

test('drops an older candidate queued while a newer receipt is pending', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b'), itemWithId('c')];
  const newest = deferred<undefined>();
  const read = vi.fn(() => newest.promise);
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$c', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  await vi.advanceTimersByTimeAsync(500);
  props.visibleEventId = '$b';
  await tick();
  newest.resolve(undefined);
  await tick();

  expect(read).toHaveBeenCalledTimes(1);
  instance.unmount();
  vi.useRealTimers();
});

test('does not flush a queued receipt after unmount', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b'), itemWithId('c')];
  const first = deferred<undefined>();
  const read = vi.fn(() => first.promise);
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$a', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  await vi.advanceTimersByTimeAsync(500);
  props.visibleEventId = '$c';
  await tick();
  instance.unmount();
  first.resolve(undefined);
  await tick();

  expect(read).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

test('leaving before the coalesce delay still sends the queued receipt', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b')];
  const read = vi.fn().mockResolvedValue(undefined);
  const instance = render(TimelineReadReceipt, {
    props: { timeline, roomId: ROOM, visibleEventId: '$b', onRead: read },
  });

  await tick();
  await vi.advanceTimersByTimeAsync(100);
  instance.unmount();
  await vi.advanceTimersByTimeAsync(1000);

  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith('$b', ROOM);
});

test('leaving for another page sends the queued receipt to the room it was read in', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [timelineItem('a')];
  const read = vi.fn().mockResolvedValue(undefined);
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$a', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  props.roomId = '';
  instance.unmount();

  expect(read).toHaveBeenCalledExactlyOnceWith('$a', ROOM);
});

test('leaving a hidden window does not send the queued receipt', async () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b')];
  const read = vi.fn().mockResolvedValue(undefined);
  const instance = render(TimelineReadReceipt, {
    props: { timeline, roomId: ROOM, visibleEventId: '$b', onRead: read },
  });

  await tick();
  instance.unmount();
  await vi.advanceTimersByTimeAsync(1000);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

  expect(read).not.toHaveBeenCalled();
});

test('keeps the newest queued receipt when the viewport moves backward', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b'), itemWithId('c')];
  const first = deferred<undefined>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(undefined);
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$a', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  await vi.advanceTimersByTimeAsync(500);
  props.visibleEventId = '$c';
  await tick();
  props.visibleEventId = '$b';
  await tick();
  first.resolve(undefined);
  await tick();

  expect(read).toHaveBeenNthCalledWith(2, '$c', ROOM);
  instance.unmount();
  vi.useRealTimers();
});

test('a queued receipt waits for the window instead of being sent while hidden', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a'), itemWithId('b'), itemWithId('c')];
  const first = deferred<undefined>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(undefined);
  const props = $state({ timeline, roomId: ROOM, visibleEventId: '$a', onRead: read });
  const instance = render(TimelineReadReceipt, { props });

  await tick();
  await vi.advanceTimersByTimeAsync(500);
  props.visibleEventId = '$c';
  await tick();
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  first.resolve(undefined);
  await tick();
  await vi.advanceTimersByTimeAsync(1000);

  expect(read).toHaveBeenCalledTimes(1);

  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  await vi.advanceTimersByTimeAsync(500);

  expect(read).toHaveBeenNthCalledWith(2, '$c', ROOM);
  instance.unmount();
  vi.useRealTimers();
});

test('hiding the document does not send the pending receipt', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [itemWithId('a')];
  const read = vi.fn(() => Promise.resolve(undefined));
  const instance = render(TimelineReadReceipt, {
    props: { timeline, roomId: ROOM, visibleEventId: '$a', onRead: read },
  });

  await tick();
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  await vi.advanceTimersByTimeAsync(1000);

  expect(read).not.toHaveBeenCalled();

  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  await vi.advanceTimersByTimeAsync(500);

  expect(read).toHaveBeenCalledExactlyOnceWith('$a', ROOM);
  instance.unmount();
  vi.useRealTimers();
});

test('unread navigation blocks receipts even when the viewport is at latest', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [timelineItem('latest')];
  const read = vi.fn().mockResolvedValue(undefined);
  const props = $state({
    timeline,
    roomId: ROOM,
    visibleEventId: '$latest',
    enabled: false,
    onRead: read,
  });
  const instance = render(TimelineReadReceipt, { props });
  await tick();
  await vi.advanceTimersByTimeAsync(500);
  expect(read).not.toHaveBeenCalled();
  props.enabled = true;
  await tick();
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledWith('$latest', ROOM);
  instance.unmount();
  vi.useRealTimers();
});

test('blocking receipts discards a previously queued receipt', async () => {
  vi.useFakeTimers();
  const timeline = new RoomTimeline({} as CoreClient);
  timeline.items = [timelineItem('latest')];
  const read = vi.fn().mockResolvedValue(undefined);
  const props = $state({
    timeline,
    roomId: ROOM,
    visibleEventId: '$latest',
    enabled: true,
    onRead: read,
  });
  const instance = render(TimelineReadReceipt, { props });
  await tick();
  props.enabled = false;
  await tick();
  await vi.advanceTimersByTimeAsync(500);
  expect(read).not.toHaveBeenCalled();
  instance.unmount();
  vi.useRealTimers();
});
