// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';
import type { CoreEvent, ThreadSidebarChange } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { timelineItem } from '../../../../tests/e2e/fixtures/timeline-items';

import { settleFirstRoom } from '#lib/rooms/first-room-gate.js';
import { THREAD_ACTIVITY_WINDOW } from '#lib/rooms/thread-roots.svelte.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { ThreadSidebar } from './thread-sidebar.svelte.js';

settleFirstRoom();

afterEach(() => {
  setPreference('showActiveThreadsInSidebar', true);
  vi.useRealTimers();
});

const room = '!room:example.org';
const other = '!other:example.org';

type Stub = ReturnType<typeof createCoreStub>;

function thread(
  id: string,
  title: string,
  timestamp: number,
  extra: Partial<Extract<ThreadSidebarChange, { op: 'thread' }>> = {}
): ThreadSidebarChange {
  return {
    op: 'thread',
    room_id: room,
    root_id: `$${id}:example.test`,
    timestamp,
    active: true,
    mention: null,
    root: { ...timelineItem(id, title), timestamp },
    ...extra,
  };
}

async function withSidebar(
  setup: (core: Stub) => void,
  run: (
    core: Stub,
    sidebar: ThreadSidebar,
    push: (...changes: ThreadSidebarChange[]) => Promise<void>
  ) => Promise<void> | void
): Promise<void> {
  const core = createCoreStub();
  const listeners: ((event: CoreEvent) => void)[] = [];
  core.subscribeEvents.mockImplementation((listener) => {
    listeners.push(listener);
    return () => {};
  });
  setup(core);
  const sidebar = new ThreadSidebar(core as unknown as CoreClient);
  sidebar.start();
  await vi.advanceTimersByTimeAsync(0);
  const push = async (...changes: ThreadSidebarChange[]) => {
    for (const listener of listeners) {
      listener({ type: 'thread_sidebar_view_diff', subscription: 1, changes });
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  try {
    await run(core, sidebar, push);
  } finally {
    sidebar.stop();
  }
}

function titles(sidebar: ThreadSidebar, roomId = room) {
  return sidebar.rows(roomId).map(({ title, pinned, unread }) => [title, pinned, unread]);
}

test('starting opens one view and asks for nothing else', async () => {
  vi.useFakeTimers();
  await withSidebar(
    (core) => {
      core.rpc.timeline.subscribeThreadSidebar.mockResolvedValue({
        subscription: 1,
        sidebar: { pins: [{ room_id: room, event_id: '$p:example.test' }], dismissed: [] },
      });
    },
    (core, sidebar) => {
      expect(sidebar.ready).toBe(true);
      expect(sidebar.hasPin(room, '$p:example.test')).toBe(true);
      expect(core.rpc.timeline.subscribeThreadSidebar).toHaveBeenCalledOnce();
      expect(core.rpc.timeline.discoverThreads).not.toHaveBeenCalled();
      expect(core.rpc.timeline.listThreads).not.toHaveBeenCalled();
      expect(core.rpc.timeline.eventItems).not.toHaveBeenCalled();
      expect(core.rpc.notifications.subscribeInbox).not.toHaveBeenCalled();
      expect(core.rpc.account.setThreadPin).not.toHaveBeenCalled();
    }
  );
});

test('pins survive the activity cutoff and only recent activity adds a row', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  await withSidebar(
    (core) => {
      core.rpc.timeline.subscribeThreadSidebar.mockResolvedValue({
        subscription: 1,
        sidebar: { pins: [{ room_id: room, event_id: '$pinned:example.test' }], dismissed: [] },
      });
    },
    async (_core, sidebar, push) => {
      await push(
        thread('pinned', 'Pinned topic', now - THREAD_ACTIVITY_WINDOW - 1, { active: false }),
        thread('active', 'Active topic', now - THREAD_ACTIVITY_WINDOW + 50),
        thread('old', 'Old topic', now - THREAD_ACTIVITY_WINDOW - 1)
      );

      expect(titles(sidebar)).toEqual([
        ['Pinned topic', true, false],
        ['Active topic', false, false],
      ]);

      await vi.advanceTimersByTimeAsync(50);
      expect(titles(sidebar)).toEqual([['Pinned topic', true, false]]);
    }
  );
});

test('a pin without a root yet still has a row', async () => {
  vi.useFakeTimers();
  await withSidebar(
    (core) => {
      core.rpc.timeline.subscribeThreadSidebar.mockResolvedValue({
        subscription: 1,
        sidebar: { pins: [{ room_id: room, event_id: '$p:example.test' }], dismissed: [] },
      });
    },
    (_core, sidebar) => {
      expect(sidebar.rows(room).map(({ id, title }) => [id, title])).toEqual([
        ['$p:example.test', ''],
      ]);
    }
  );
});

test('a push without a root keeps the title it had', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  await withSidebar(
    () => {},
    async (_core, sidebar, push) => {
      await push(thread('a', 'First title', now - 1000));
      await push(thread('a', '', now - 10, { root: null }));

      expect(sidebar.rows(room)).toMatchObject([{ title: 'First title', timestamp: now - 10 }]);
    }
  );
});

test('a removed or dismissed thread leaves the list', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  await withSidebar(
    () => {},
    async (_core, sidebar, push) => {
      await push(thread('a', 'A', now - 10), thread('b', 'B', now - 20));
      await push({ op: 'removed', room_id: room, root_id: '$a:example.test' });
      expect(titles(sidebar)).toEqual([['B', false, false]]);

      await push(
        { op: 'document', pins: [], dismissed: [{ room_id: room, event_id: '$b:example.test' }] },
        { op: 'removed', room_id: room, root_id: '$b:example.test' }
      );
      expect(sidebar.rows(room)).toEqual([]);
      expect(sidebar.isDismissed(room, '$b:example.test')).toBe(true);
    }
  );
});

test('showActiveThreadsInSidebar keeps only pins', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  setPreference('showActiveThreadsInSidebar', false);
  await withSidebar(
    (core) => {
      core.rpc.timeline.subscribeThreadSidebar.mockResolvedValue({
        subscription: 1,
        sidebar: { pins: [{ room_id: room, event_id: '$pinned:example.test' }], dismissed: [] },
      });
    },
    async (_core, sidebar, push) => {
      await push(
        thread('pinned', 'Pinned topic', now - 5, { active: false }),
        thread('active', 'Active topic', now - 5)
      );

      expect(titles(sidebar)).toEqual([['Pinned topic', true, false]]);
      expect(sidebar.isAutoListed(room, '$active:example.test')).toBe(false);
    }
  );
});

test('a mention is unread until the open room publishes its read state', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  await withSidebar(
    () => {},
    async (_core, sidebar, push) => {
      await push(
        thread('m', 'Mentioned topic', now - 500, {
          mention: { timestamp: now - 500, unread: true },
        })
      );
      expect(titles(sidebar)).toEqual([['Mentioned topic', false, true]]);
      expect(sidebar.isAutoListed(room, '$m:example.test')).toBe(true);

      await vi.advanceTimersByTimeAsync(1000);
      sidebar.publishUnread(room, new Map());
      expect(titles(sidebar)).toEqual([['Mentioned topic', false, false]]);

      sidebar.publishUnread(room, new Map([['$m:example.test', { fresh: true, replies: 1 }]]));
      expect(titles(sidebar)).toEqual([['Mentioned topic', false, true]]);
    }
  );
});

test('remembered roots title a thread and replies list it at once', async () => {
  vi.useFakeTimers();
  await withSidebar(
    () => {},
    (_core, sidebar) => {
      sidebar.noteReply(room, '$r:example.test', timelineItem('r', 'Reply topic'));
      expect(titles(sidebar)).toEqual([['Reply topic', false, false]]);

      sidebar.remember(room, [{ ...timelineItem('r', 'Renamed topic'), timestamp: Date.now() }]);
      expect(titles(sidebar)).toEqual([['Renamed topic', false, false]]);
    }
  );
});

test('pinning and dismissing are plain writes that the core pushes back', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  await withSidebar(
    (core) => {
      core.rpc.account.setThreadPin.mockResolvedValue({ pins: [], dismissed: [] });
      core.rpc.account.setThreadDismissed.mockResolvedValue({ pins: [], dismissed: [] });
    },
    async (core, sidebar, push) => {
      await sidebar.togglePin(room, '$a:example.test', timelineItem('a', 'A'));
      expect(core.rpc.account.setThreadPin).toHaveBeenCalledExactlyOnceWith({
        room_id: room,
        event_id: '$a:example.test',
        pinned: true,
      });
      expect(sidebar.hasPin(room, '$a:example.test')).toBe(false);

      await push({
        op: 'document',
        pins: [{ room_id: room, event_id: '$a:example.test' }],
        dismissed: [],
      });
      expect(sidebar.hasPin(room, '$a:example.test')).toBe(true);
      expect(titles(sidebar)).toEqual([['A', true, false]]);

      await sidebar.togglePin(room, '$a:example.test');
      expect(core.rpc.account.setThreadPin).toHaveBeenLastCalledWith({
        room_id: room,
        event_id: '$a:example.test',
        pinned: false,
      });

      await push(
        {
          op: 'document',
          pins: [],
          dismissed: [{ room_id: room, event_id: '$b:example.test' }],
        },
        thread('b', 'B', now - 5)
      );
      sidebar.noteReply(room, '$b:example.test', null);
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.account.setThreadDismissed).toHaveBeenCalledExactlyOnceWith({
        room_id: room,
        event_id: '$b:example.test',
        dismissed: false,
      });
    }
  );
});

test('rooms that become visible together are sent in one request', async () => {
  vi.useFakeTimers();
  await withSidebar(
    () => {},
    async (core, sidebar) => {
      sidebar.discover(room, 'a');
      sidebar.discover(other, 'a');
      sidebar.discover('!third:example.org', 'a', false);
      await vi.advanceTimersByTimeAsync(0);

      expect(core.rpc.timeline.discoverThreads.mock.calls.map(([params]) => params)).toEqual([
        { subscription: 1, room_ids: [room, other], include_active: true },
        { subscription: 1, room_ids: ['!third:example.org'], include_active: false },
      ]);
    }
  );
});

test('a new revision of a searched room costs no request unless the room went stale', async () => {
  vi.useFakeTimers();
  await withSidebar(
    () => {},
    async (core, sidebar, push) => {
      sidebar.discover(room, 'a');
      await vi.advanceTimersByTimeAsync(0);
      sidebar.discover(room, 'b');
      sidebar.discover(room, 'c');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledOnce();

      await push({ op: 'stale', room_ids: [other] });
      sidebar.discover(room, 'd');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledOnce();

      await push({ op: 'stale', room_ids: [room] });
      sidebar.discover(room, 'd');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledOnce();
      sidebar.discover(room, 'e');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledTimes(2);

      await push({ op: 'stale', room_ids: null });
      sidebar.discover(room, 'f');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledTimes(3);
    }
  );
});

test('changing the preference searches the room again', async () => {
  vi.useFakeTimers();
  await withSidebar(
    () => {},
    async (core, sidebar) => {
      sidebar.discover(room, 'a', false);
      await vi.advanceTimersByTimeAsync(0);
      sidebar.discover(room, 'a', true);
      await vi.advanceTimersByTimeAsync(0);

      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('a failed request is made again on the next visit', async () => {
  vi.useFakeTimers();
  await withSidebar(
    (core) => {
      core.rpc.timeline.discoverThreads.mockRejectedValueOnce(new Error('gone'));
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'a');
      await vi.advanceTimersByTimeAsync(0);
      sidebar.discover(room, 'a');
      await vi.advanceTimersByTimeAsync(0);

      expect(core.rpc.timeline.discoverThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('stopping closes the view and forgets every room', async () => {
  vi.useFakeTimers();
  const core = createCoreStub();
  const sidebar = new ThreadSidebar(core as unknown as CoreClient);
  sidebar.start();
  await vi.advanceTimersByTimeAsync(0);
  sidebar.discover(room, 'a');

  sidebar.stop();
  await vi.advanceTimersByTimeAsync(0);

  expect(core.rpc.timeline.unsubscribe).toHaveBeenCalledExactlyOnceWith({ subscription: 1 });
  expect(core.rpc.timeline.discoverThreads).not.toHaveBeenCalled();
  expect(sidebar.ready).toBe(false);
});
