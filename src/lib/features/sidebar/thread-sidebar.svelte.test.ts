// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';
import type { CoreEvent } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { timelineItem } from '../../../../tests/e2e/fixtures/timeline-items';

import { settleFirstRoom } from '#lib/rooms/first-room-gate.js';
import { THREAD_ACTIVITY_WINDOW } from '#lib/rooms/thread-roots.svelte.js';
import { clearThreadRepliesCache } from '#lib/rooms/thread-replies.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { ThreadSidebar } from './thread-sidebar.svelte.js';

settleFirstRoom();

afterEach(() => {
  clearThreadRepliesCache();
  setPreference('showActiveThreadsInSidebar', true);
  vi.useRealTimers();
});

const room = '!room:example.org';

function activeThread(id: string, title: string, latestTimestamp: number, participated = true) {
  return {
    ...timelineItem(id, title),
    timestamp: latestTimestamp,
    thread_summary: {
      num_replies: 2,
      latest_event_id: `$${id}-reply:example.test`,
      latest_timestamp: latestTimestamp,
      latest_sender: '@bob:example.test',
      current_user_participated: participated,
      latest_body: 'Reply',
      latest_fallback: null,
      latest_emotes: [],
    },
  };
}

async function withSidebar(
  setup: (core: ReturnType<typeof createCoreStub>) => void,
  run: (core: ReturnType<typeof createCoreStub>, sidebar: ThreadSidebar) => Promise<void>
): Promise<void> {
  const core = createCoreStub();
  setup(core);
  const sidebar = new ThreadSidebar(core as unknown as CoreClient);
  sidebar.start();
  try {
    await run(core, sidebar);
  } finally {
    sidebar.stop();
  }
}

test('personal pins survive the activity cutoff and only recent participation adds a row', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const pinned = {
    ...timelineItem('pinned', 'Pinned topic'),
    timestamp: now - THREAD_ACTIVITY_WINDOW - 1,
  };
  const active = activeThread('active', 'Active topic', now - THREAD_ACTIVITY_WINDOW + 50);
  const nonParticipated = {
    ...activeThread('other', 'Other topic', now - 500, false),
    sender: '@bob:example.test',
    is_own: false,
  };
  const old = { ...timelineItem('old', 'Old topic'), timestamp: now - THREAD_ACTIVITY_WINDOW - 1 };

  await withSidebar(
    (core) => {
      core.rpc.account.threadSidebar.mockResolvedValue({
        pins: [{ room_id: room, event_id: pinned.event_id ?? '' }],
        dismissed: [],
      });
      core.rpc.account.setThreadPin.mockResolvedValue({ pins: [], dismissed: [] });
      core.rpc.timeline.eventItems.mockResolvedValue([pinned]);
      core.rpc.timeline.listThreads.mockResolvedValue({
        roots: [active, nonParticipated, old],
        next_batch: null,
      });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'first');
      await vi.advanceTimersByTimeAsync(0);

      expect(core.rpc.timeline.listThreads).toHaveBeenCalledExactlyOnceWith({
        room_id: room,
        from: null,
        participated: true,
      });
      expect(sidebar.rows(room).map(({ title, pinned: isPinned }) => [title, isPinned])).toEqual([
        ['Pinned topic', true],
        ['Active topic', false],
      ]);

      await vi.advanceTimersByTimeAsync(50);
      expect(sidebar.rows(room).map(({ title }) => title)).toEqual(['Pinned topic']);

      await sidebar.togglePin(room, '$pinned:example.test');
      expect(core.rpc.account.setThreadPin).toHaveBeenCalledExactlyOnceWith({
        room_id: room,
        event_id: '$pinned:example.test',
        pinned: false,
      });
      expect(sidebar.rows(room)).toEqual([]);
    }
  );
});

test('a thread we were mentioned in gets a row without participating', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const root = activeThread('mentioned', 'Mentioned topic', now - 500, false);
  const mention = {
    room_id: room,
    event_id: '$mention:example.test',
    ts: now - 500,
    sender: '@bob:example.test',
    sender_name: null,
    body: null,
    emotes: [],
    highlight: true,
    is_direct: false,
    encrypted: false,
    read: false,
    thread_root: root.event_id ?? '',
    reply: false,
  };
  const listeners: ((event: CoreEvent) => void)[] = [];

  await withSidebar(
    (core) => {
      core.subscribeEvents.mockImplementation((next) => {
        listeners.push(next);
        return () => {};
      });
      core.rpc.account.threadSidebar.mockResolvedValue({ pins: [], dismissed: [] });
      core.rpc.notifications.inbox.mockResolvedValue({ items: [], has_more: false });
      core.rpc.timeline.eventItems.mockResolvedValue([root]);
    },
    async (core, sidebar) => {
      await vi.advanceTimersByTimeAsync(0);
      expect(sidebar.rows(room)).toEqual([]);

      core.rpc.notifications.inbox.mockResolvedValue({ items: [mention], has_more: false });
      for (const listener of listeners) listener({ type: 'inbox_changed' });
      await vi.advanceTimersByTimeAsync(0);

      expect(sidebar.rows(room).map(({ title, unread }) => [title, unread])).toEqual([
        ['Mentioned topic', true],
      ]);
    }
  );
});

test('showActiveThreadsInSidebar keeps only pins and skips active discovery until re-enabled', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const pinned = {
    ...timelineItem('pinned', 'Pinned topic'),
    timestamp: now - THREAD_ACTIVITY_WINDOW - 1,
  };
  const active = activeThread('active', 'Active topic', now - 500);
  setPreference('showActiveThreadsInSidebar', false);

  await withSidebar(
    (core) => {
      core.rpc.account.threadSidebar.mockResolvedValue({
        pins: [{ room_id: room, event_id: pinned.event_id ?? '' }],
        dismissed: [],
      });
      core.rpc.timeline.eventItems.mockResolvedValue([pinned]);
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [active], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'first');
      await vi.advanceTimersByTimeAsync(0);

      expect(core.rpc.timeline.listThreads).not.toHaveBeenCalled();
      expect(sidebar.rows(room).map(({ title, pinned: isPinned }) => [title, isPinned])).toEqual([
        ['Pinned topic', true],
      ]);

      setPreference('showActiveThreadsInSidebar', true);
      sidebar.discover(room, 'first');
      await vi.advanceTimersByTimeAsync(0);

      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);
      expect(sidebar.rows(room).map(({ title, pinned: isPinned }) => [title, isPinned])).toEqual([
        ['Pinned topic', true],
        ['Active topic', false],
      ]);
    }
  );
});

test('dismissing a participated thread hides it until restored by un-dismiss, pin, or reply', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const active = activeThread('active', 'Active topic', now - 500);
  const ref = { room_id: room, event_id: '$active:example.test' };

  await withSidebar(
    (core) => {
      core.rpc.account.threadSidebar.mockResolvedValue({ pins: [], dismissed: [] });
      core.rpc.account.setThreadDismissed.mockImplementation(({ dismissed }) =>
        Promise.resolve({ pins: [], dismissed: dismissed ? [ref] : [] })
      );
      core.rpc.account.setThreadPin.mockImplementation(({ pinned }) =>
        Promise.resolve({ pins: pinned ? [ref] : [], dismissed: [] })
      );
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [active], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      expect(sidebar.isAutoListed(room, '$active:example.test')).toBe(true);
      expect(sidebar.rows(room).map(({ id }) => id)).toEqual(['$active:example.test']);

      await sidebar.setDismissed(room, '$active:example.test', true);
      expect(sidebar.isDismissed(room, '$active:example.test')).toBe(true);
      expect(sidebar.isAutoListed(room, '$active:example.test')).toBe(false);
      expect(sidebar.rows(room)).toEqual([]);

      sidebar.discover(room, 'r2');
      await vi.advanceTimersByTimeAsync(0);
      expect(sidebar.rows(room)).toEqual([]);

      await sidebar.setDismissed(room, '$active:example.test', false);
      expect(sidebar.isDismissed(room, '$active:example.test')).toBe(false);
      expect(sidebar.rows(room).map(({ id }) => id)).toEqual(['$active:example.test']);

      await sidebar.setDismissed(room, '$active:example.test', true);
      expect(sidebar.rows(room)).toEqual([]);

      sidebar.noteReply(room, '$active:example.test', active);
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.account.setThreadDismissed).toHaveBeenLastCalledWith({
        room_id: room,
        event_id: '$active:example.test',
        dismissed: false,
      });
      expect(sidebar.rows(room).map(({ id }) => id)).toEqual(['$active:example.test']);

      await sidebar.setDismissed(room, '$active:example.test', true);
      await sidebar.togglePin(room, '$active:example.test');
      expect(sidebar.hasPin(room, '$active:example.test')).toBe(true);
      expect(sidebar.isDismissed(room, '$active:example.test')).toBe(false);
      expect(sidebar.rows(room).map(({ id, pinned }) => [id, pinned])).toEqual([
        ['$active:example.test', true],
      ]);
    }
  );
});

test('pinning updates optimistically without blocking other threads and rolls back on failure', async () => {
  const refA = { room_id: room, event_id: '$a:example.test' };
  const refB = { room_id: room, event_id: '$b:example.test' };
  const firstRpc = Promise.withResolvers<{ pins: (typeof refA)[]; dismissed: [] }>();
  const secondRpc = Promise.withResolvers<{ pins: (typeof refA)[]; dismissed: [] }>();
  const rollbackRpc = Promise.withResolvers<{ pins: (typeof refA)[]; dismissed: [] }>();

  await withSidebar(
    (core) => {
      core.rpc.account.threadSidebar.mockResolvedValue({ pins: [], dismissed: [] });
      core.rpc.account.setThreadPin
        .mockImplementationOnce(() => firstRpc.promise)
        .mockImplementationOnce(() => secondRpc.promise)
        .mockImplementationOnce(() => rollbackRpc.promise);
    },
    async (core, sidebar) => {
      await Promise.resolve();
      const first = sidebar.togglePin(room, refA.event_id);
      expect(sidebar.hasPin(room, refA.event_id)).toBe(true);

      const second = sidebar.togglePin(room, refB.event_id);
      expect(sidebar.hasPin(room, refA.event_id)).toBe(true);
      expect(sidebar.hasPin(room, refB.event_id)).toBe(true);
      await Promise.resolve();
      expect(core.rpc.account.setThreadPin).toHaveBeenCalledTimes(1);

      firstRpc.resolve({ pins: [refA], dismissed: [] });
      await first;
      expect(sidebar.hasPin(room, refB.event_id)).toBe(true);
      expect(core.rpc.account.setThreadPin).toHaveBeenCalledTimes(2);

      secondRpc.resolve({ pins: [refA, refB], dismissed: [] });
      await second;
      expect(sidebar.hasPin(room, refA.event_id)).toBe(true);
      expect(sidebar.hasPin(room, refB.event_id)).toBe(true);

      const fail = sidebar.togglePin(room, refA.event_id);
      expect(sidebar.hasPin(room, refA.event_id)).toBe(false);
      rollbackRpc.reject(new Error('network error'));
      await expect(fail).rejects.toThrow('network error');
      expect(sidebar.hasPin(room, refA.event_id)).toBe(true);
      expect(sidebar.hasPin(room, refB.event_id)).toBe(true);
    }
  );
});

test('discovery asks the server once per room and follows thread replies from sync', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const me = '@me:example.test';
  const mine = {
    ...activeThread('mine', 'My topic', now - 500),
    thread_summary: {
      ...activeThread('mine', 'My topic', now - 500).thread_summary,
      latest_sender: me,
    },
  };
  const other = {
    ...activeThread('other', 'Other topic', now + 2),
    thread_summary: {
      ...activeThread('other', 'Other topic', now + 2).thread_summary,
      latest_sender: me,
    },
  };
  const listeners: ((event: CoreEvent) => void)[] = [];
  const emit = (event: CoreEvent) => {
    for (const listener of listeners) listener(event);
  };
  const reply = (rootId: string, sender: string, timestamp: number) => {
    emit({ type: 'thread_reply', room_id: room, root_id: rootId, sender, timestamp });
  };

  await withSidebar(
    (core) => {
      core.session = { user_id: me };
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [mine], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      sidebar.discover(room, 'r2');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);

      reply('$mine:example.test', '@bob:example.test', now);
      expect(sidebar.rows(room).map(({ id, timestamp }) => [id, timestamp])).toEqual([
        ['$mine:example.test', now],
      ]);

      reply('$other:example.test', '@bob:example.test', now);
      reply('$other:example.test', '@bob:example.test', now + 1);
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
      expect(sidebar.rows(room).map(({ id }) => id)).toEqual(['$mine:example.test']);

      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [mine, other], next_batch: null });
      reply('$other:example.test', me, now + 2);
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(3);
      expect(sidebar.rows(room).map(({ title }) => title)).toEqual(['Other topic', 'My topic']);
    }
  );
});

test('after a sync outage a room is checked again once it has new activity', async () => {
  vi.useFakeTimers();
  const listeners: ((event: CoreEvent) => void)[] = [];
  const emit = (event: CoreEvent) => {
    for (const listener of listeners) listener(event);
  };

  await withSidebar(
    (core) => {
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      emit({ type: 'sync_status', state: 'offline' });
      emit({ type: 'sync_status', state: 'live' });
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);

      sidebar.discover(room, 'r2');
      sidebar.discover(room, 'r3');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('a sync gap checks the room again at most once every five minutes', async () => {
  vi.useFakeTimers();
  const listeners: ((event: CoreEvent) => void)[] = [];
  const gap = () => {
    for (const listener of listeners) listener({ type: 'timeline_gap', room_id: room });
  };

  await withSidebar(
    (core) => {
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      gap();
      gap();
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      gap();
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(3);
    }
  );
});

test('sync gap checks that find nothing new back off up to an hour', async () => {
  vi.useFakeTimers();
  const listeners: ((event: CoreEvent) => void)[] = [];
  const gap = () => {
    for (const listener of listeners) listener({ type: 'timeline_gap', room_id: room });
  };

  await withSidebar(
    (core) => {
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      const checksAfter = async (minutes: number) => {
        gap();
        await vi.advanceTimersByTimeAsync(minutes * 60_000);
        return core.rpc.timeline.listThreads.mock.calls.length;
      };
      expect(await checksAfter(5)).toBe(2);
      expect(await checksAfter(9)).toBe(2);
      expect(await checksAfter(1)).toBe(3);
      expect(await checksAfter(20)).toBe(4);
      expect(await checksAfter(40)).toBe(5);
      expect(await checksAfter(59)).toBe(5);
      expect(await checksAfter(1)).toBe(6);
      expect(await checksAfter(60)).toBe(7);
    }
  );
});

test('a room whose thread list failed to load is checked again on its next activity', async () => {
  vi.useFakeTimers();

  await withSidebar(
    (core) => {
      core.rpc.timeline.listThreads
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);

      sidebar.discover(room, 'r2');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('own replies are checked once per thread and old ones are ignored', async () => {
  vi.useFakeTimers();
  const me = '@me:example.test';
  const listeners: ((event: CoreEvent) => void)[] = [];
  const reply = (rootId: string, timestamp: number) => {
    for (const listener of listeners) {
      listener({ type: 'thread_reply', room_id: room, root_id: rootId, sender: me, timestamp });
    }
  };

  await withSidebar(
    (core) => {
      core.session = { user_id: me };
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);

      reply('$old:example.test', Date.now() - THREAD_ACTIVITY_WINDOW - 1);
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);
      expect(sidebar.rows(room)).toEqual([]);

      reply('$new:example.test', Date.now());
      await vi.advanceTimersByTimeAsync(0);
      reply('$new:example.test', Date.now());
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('after an outage a room is checked again only for activity newer than it has seen', async () => {
  vi.useFakeTimers();
  const listeners: ((event: CoreEvent) => void)[] = [];

  await withSidebar(
    (core) => {
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      sidebar.discover(room, 'r2');
      for (const listener of listeners) listener({ type: 'sync_status', state: 'offline' });
      sidebar.discover(room, 'r2');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);

      sidebar.discover(room, 'r3');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('a quiet room whose thread list failed to load is tried again after five minutes', async () => {
  vi.useFakeTimers();

  await withSidebar(
    (core) => {
      core.rpc.timeline.listThreads
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
    }
  );
});

test('a sync gap no room is named for marks every room for a check on its next activity', async () => {
  vi.useFakeTimers();
  const listeners: ((event: CoreEvent) => void)[] = [];

  await withSidebar(
    (core) => {
      core.subscribeEvents.mockImplementation((listener) => {
        listeners.push(listener);
        return () => {};
      });
      core.rpc.timeline.listThreads.mockResolvedValue({ roots: [], next_batch: null });
    },
    async (core, sidebar) => {
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      for (const listener of listeners) listener({ type: 'timeline_gap', room_id: null });
      sidebar.discover(room, 'r1');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(1);
      sidebar.discover(room, 'r2');
      await vi.advanceTimersByTimeAsync(0);
      expect(core.rpc.timeline.listThreads).toHaveBeenCalledTimes(2);
    }
  );
});
