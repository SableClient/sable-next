import { expect, onTestFinished, test, vi } from 'vitest';
import type { CoreEvent, ThreadsChange, TimelineItemView } from '#src/generated/protocol';
import { createCoreStub } from '#lib/core/__mocks__/context.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { timelineItem } from '../../../tests/e2e/fixtures/timeline-items';
import { ThreadRoots } from './thread-roots.svelte';

const item = (id: string) => timelineItem(id, id);
const room = '!forum:example.test';
const status = { loading: false, failed: false, has_more: false };

function opened(subscription: number, roots: TimelineItemView[], overrides = {}) {
  return { subscription, roots, status: { ...status, ...overrides } };
}

function fixture(options?: { lazyPreviews?: boolean }) {
  const listeners = new Set<(event: CoreEvent) => void>();
  const core = createCoreStub();
  core.subscribeEvents.mockImplementation((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  const timeline = core.rpc.timeline;
  timeline.unsubscribe.mockResolvedValue(null);
  timeline.loadThreads.mockResolvedValue(null);
  const roots = new ThreadRoots(core as unknown as CoreClient, options);
  onTestFinished(() => {
    roots.stop();
  });
  return {
    timeline,
    roots,
    push: (subscription: number, change: Partial<ThreadsChange>) => {
      for (const listener of listeners) {
        listener({
          type: 'threads_view_diff',
          subscription,
          change: { roots: [], latest: [], unread: null, receipts: null, status, ...change },
        });
      }
    },
  };
}

test('applies the changes of its own view, also those pushed before it opened', async () => {
  const { timeline, roots, push } = fixture();
  const [a, b, c] = ['a', 'b', 'c'].map((id) => item(id));
  timeline.subscribeThreads.mockImplementationOnce(() => {
    push(1, { roots: [{ op: 'push_back', value: b }] });
    return Promise.resolve(opened(1, [a]));
  });
  const starting = roots.start(room);
  expect(roots.loading).toBe(true);
  await starting;
  expect(roots.loading).toBe(false);
  expect(roots.items).toEqual([a, b]);

  push(2, { roots: [{ op: 'push_back', value: c }] });
  push(1, {
    latest: [{ op: 'push_back', value: c }],
    unread: [{ root_id: '$a', fresh: true, replies: 0 }],
    receipts: [{ root_id: '$b', unread: false }],
  });
  expect(roots.items).toEqual([a, b]);
  expect(roots.latestById.get(c.event_id)).toBe(c);
  expect(roots.activity.get('$a')).toMatchObject({ fresh: true, replies: 0 });
  expect(roots.receipts).toEqual(new Map([['$b', false]]));

  push(1, {});
  expect(roots.activity.size).toBe(1);
});

test('retrying opens a view that never opened and reloads one that did', async () => {
  const { timeline, roots } = fixture();
  timeline.subscribeThreads
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(opened(1, [], { failed: true }));
  await roots.start(room);
  expect(roots.error).toBe(true);

  await roots.retry();
  expect(timeline.subscribeThreads).toHaveBeenCalledTimes(2);
  expect(roots.error).toBe(true);

  await roots.retry();
  expect(timeline.loadThreads).toHaveBeenCalledWith({ subscription: 1, more: false });
  expect(roots.error).toBe(false);
});

test('a page that fails is reported as soon as the request ends', async () => {
  const { timeline, roots } = fixture();
  await roots.start(room);
  await roots.loadMore();
  expect(timeline.loadThreads).not.toHaveBeenCalled();

  timeline.subscribeThreads.mockResolvedValueOnce(opened(1, [], { has_more: true }));
  timeline.loadThreads.mockRejectedValueOnce(new Error('offline'));
  await roots.start(room);
  await roots.loadMore();
  expect(roots.error).toBe(true);
  expect(roots.hasMore).toBe(true);
});

test('what is read or previewed while the view opens reaches it once it is open', async () => {
  const { timeline, roots } = fixture({ lazyPreviews: true });
  const starting = roots.start(room);
  roots.markRootRead('$a');
  roots.markRead('$b', item('reply'));
  roots.setPreviewing(true);
  roots.setPreviewing(true);
  await starting;

  expect(timeline.subscribeThreads).toHaveBeenCalledWith({ room_id: room, previews: 'none' });
  await vi.waitFor(() => {
    expect(timeline.setThreadPreviews.mock.calls).toEqual([
      [{ subscription: 1, previews: 'missing' }],
    ]);
  });
  const { event_id, timestamp } = item('reply');
  expect(timeline.markThreadRead.mock.calls).toEqual([
    [{ subscription: 1, root_event_id: '$a' }],
    [{ subscription: 1, root_event_id: '$b', reply: { event_id, timestamp } }],
  ]);
});
