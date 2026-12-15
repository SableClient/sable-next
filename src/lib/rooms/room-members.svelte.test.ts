// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { expect, test, vi } from 'vitest';

import type { CoreEvent, MemberListChange, MemberView } from '#src/generated/protocol';

import { memberView } from '#lib/test-support/room-views.js';

import { RoomMemberLoader } from './room-members.svelte';

const ROOM = '!room:example.org';

function member(userId: string, displayName: string | null = null): MemberView {
  return memberView({ user_id: userId, display_name: displayName, real_name: displayName });
}

function setup(
  subscribe: (roomId: string) => Promise<{ subscription: number; members: MemberView[] }>,
  { initialRoom = ROOM, initiallyActive = true } = {}
) {
  let emit!: (event: CoreEvent) => void;
  const subscribeMembers = vi.fn(({ room_id }: { room_id: string }) => subscribe(room_id));
  const unsubscribe = vi.fn(() => Promise.resolve());
  const core = {
    rpc: { members: { subscribe: subscribeMembers }, timeline: { unsubscribe } },
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      emit = listener;
      return () => {};
    },
  };
  let room = $state(initialRoom);
  let active = $state(initiallyActive);
  let loader!: RoomMemberLoader;
  const cleanup = $effect.root(() => {
    loader = new RoomMemberLoader(
      core as never,
      () => room,
      () => active
    );
  });
  flushSync();
  return {
    loader,
    subscribeMembers,
    unsubscribe,
    diff: (subscription: number, ...changes: MemberListChange[]) => {
      emit({ type: 'member_list_diff', subscription, changes });
    },
    switchTo: (next: string) => {
      room = next;
      flushSync();
    },
    setActive: (next: boolean) => {
      active = next;
      flushSync();
    },
    cleanup,
  };
}

const opened = (...members: MemberView[]) => Promise.resolve({ subscription: 7, members });
const ids = (loader: RoomMemberLoader) => loader.members.map((entry) => entry.user_id);

test('shows the snapshot the subscription opens with', async () => {
  const { loader, cleanup } = setup(() => opened(member('@a:b')));
  expect(loader.loading).toBe(true);
  await vi.waitFor(() => {
    expect(ids(loader)).toEqual(['@a:b']);
  });
  expect(loader.loading).toBe(false);
  cleanup();
});

test('an empty snapshot keeps loading until the core pushes the list', async () => {
  const { loader, diff, cleanup } = setup(() => opened());
  await vi.waitFor(() => {
    expect(loader.roomId).toBe(ROOM);
  });
  await Promise.resolve();
  expect(loader.loading).toBe(true);

  diff(7, { op: 'reset', members: [member('@a:b')] });
  expect(ids(loader)).toEqual(['@a:b']);
  expect(loader.loading).toBe(false);
  cleanup();
});

test('applies upserts and resets pushed for its own subscription only', async () => {
  const { loader, diff, cleanup } = setup(() => opened(member('@a:b'), member('@c:d')));
  await vi.waitFor(() => {
    expect(loader.members).toHaveLength(2);
  });
  diff(8, { op: 'upsert', member: member('@a:b', 'Other') });
  diff(
    7,
    { op: 'upsert', member: member('@a:b', 'Renamed') },
    { op: 'upsert', member: member('@e:f', 'Joined') }
  );
  expect(loader.members.map((entry) => [entry.user_id, entry.display_name])).toEqual([
    ['@a:b', 'Renamed'],
    ['@c:d', null],
    ['@e:f', 'Joined'],
  ]);

  diff(7, { op: 'reset', members: [member('@g:h')] });
  expect(ids(loader)).toEqual(['@g:h']);
  cleanup();
});

test('keeps diffs that arrive before the subscription resolves', async () => {
  const pending = Promise.withResolvers<{ subscription: number; members: MemberView[] }>();
  const { loader, diff, cleanup } = setup(() => pending.promise);
  diff(7, { op: 'upsert', member: member('@e:f') });
  expect(loader.members).toEqual([]);

  pending.resolve({ subscription: 7, members: [member('@a:b')] });
  await vi.waitFor(() => {
    expect(ids(loader)).toEqual(['@a:b', '@e:f']);
  });
  cleanup();
});

test('a pending subscription cannot block or replace the next room', async () => {
  const pending = {
    '!first:example.org': Promise.withResolvers<{ subscription: number; members: MemberView[] }>(),
    '!second:example.org': Promise.withResolvers<{ subscription: number; members: MemberView[] }>(),
  };
  const { loader, switchTo, unsubscribe, cleanup } = setup(
    (roomId) => pending[roomId as keyof typeof pending].promise,
    { initialRoom: '!first:example.org' }
  );
  expect(loader.roomId).toBe('!first:example.org');

  switchTo('!second:example.org');
  pending['!first:example.org'].resolve({ subscription: 1, members: [member('@first:b')] });
  await Promise.resolve();
  expect(loader.roomId).toBe('!second:example.org');
  expect(loader.members).toEqual([]);
  expect(loader.loading).toBe(true);
  await vi.waitFor(() => {
    expect(unsubscribe).toHaveBeenCalledWith({ subscription: 1 });
  });

  pending['!second:example.org'].resolve({ subscription: 2, members: [member('@second:b')] });
  await vi.waitFor(() => {
    expect(ids(loader)).toEqual(['@second:b']);
  });
  expect(loader.loading).toBe(false);
  cleanup();
});

test('subscribes only while active and unsubscribes when it stops', async () => {
  const { loader, subscribeMembers, unsubscribe, setActive, cleanup } = setup(
    () => opened(member('@a:b')),
    { initiallyActive: false }
  );
  expect(subscribeMembers).not.toHaveBeenCalled();
  expect(loader.roomId).toBeNull();

  setActive(true);
  await vi.waitFor(() => {
    expect(ids(loader)).toEqual(['@a:b']);
  });

  setActive(false);
  expect(unsubscribe).toHaveBeenCalledWith({ subscription: 7 });
  expect(loader.members).toEqual([]);
  cleanup();
});

test('stops loading when the subscription fails', async () => {
  const { loader, cleanup } = setup(() => Promise.reject(new Error('failed')));
  await vi.waitFor(() => {
    expect(loader.loading).toBe(false);
  });
  expect(loader.members).toEqual([]);
  cleanup();
});
