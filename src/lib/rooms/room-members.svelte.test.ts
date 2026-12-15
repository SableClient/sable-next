// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { CoreEvent, MemberView } from '#src/generated/protocol';

import { memberView } from '#lib/test-support/room-views.js';

import { MEMBER_RETRY_DELAYS_MS, RoomMemberLoader } from './room-members.svelte';

const ROOM = '!room:example.org';

afterEach(() => vi.useRealTimers());

function member(userId: string, displayName: string | null = null): MemberView {
  return memberView({ user_id: userId, display_name: displayName, real_name: displayName });
}

function setup(list: (roomId: string) => Promise<MemberView[]>, initialRoom = ROOM) {
  let emit!: (event: CoreEvent) => void;
  const fetchMembers = vi.fn(({ room_id }: { room_id: string }) => list(room_id));
  const core = {
    rpc: { members: { list: fetchMembers } },
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      emit = listener;
      return () => {};
    },
  };
  let room = $state(initialRoom);
  let loader!: RoomMemberLoader;
  const cleanup = $effect.root(() => {
    loader = new RoomMemberLoader(core as never, () => room);
  });
  flushSync();
  return {
    loader,
    fetchMembers,
    emit: (event: CoreEvent) => {
      emit(event);
    },
    switchTo: (next: string) => {
      room = next;
      flushSync();
    },
    cleanup,
  };
}

test('loads the room members and retries failed and empty reads', async () => {
  vi.useFakeTimers();
  const results = [new Error('failed'), [], [member('@a:b')]];
  const { loader, fetchMembers, cleanup } = setup(() => {
    const next = results.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next as MemberView[]);
  });
  expect(loader.loading).toBe(true);
  await vi.runAllTimersAsync();
  expect(fetchMembers).toHaveBeenCalledTimes(3);
  expect(loader.loading).toBe(false);
  expect(loader.members.map((entry) => entry.user_id)).toEqual(['@a:b']);
  cleanup();
});

test('stops after the last retry', async () => {
  vi.useFakeTimers();
  const { loader, fetchMembers, cleanup } = setup(() => Promise.reject(new Error('failed')));
  await vi.runAllTimersAsync();
  expect(fetchMembers).toHaveBeenCalledTimes(MEMBER_RETRY_DELAYS_MS.length + 1);
  expect(loader.loading).toBe(false);
  expect(loader.members).toEqual([]);
  cleanup();
});

test('a pending member load cannot block or replace the next room', async () => {
  const pending = {
    '!first:example.org': Promise.withResolvers<MemberView[]>(),
    '!second:example.org': Promise.withResolvers<MemberView[]>(),
  } as Record<string, PromiseWithResolvers<MemberView[]>>;
  const { loader, switchTo, cleanup } = setup(
    (roomId) => pending[roomId].promise,
    '!first:example.org'
  );
  expect(loader.roomId).toBe('!first:example.org');

  switchTo('!second:example.org');
  pending['!first:example.org'].resolve([member('@first:example.org')]);
  await Promise.resolve();
  expect(loader.roomId).toBe('!second:example.org');
  expect(loader.members).toEqual([]);
  expect(loader.loading).toBe(true);

  pending['!second:example.org'].resolve([member('@second:example.org')]);
  await vi.waitFor(() => {
    expect(loader.members.map((entry) => entry.user_id)).toEqual(['@second:example.org']);
  });
  expect(loader.loading).toBe(false);
  cleanup();
});

test('applies the member carried by a membership change without reloading the list', async () => {
  const { loader, fetchMembers, emit, cleanup } = setup(() =>
    Promise.resolve([member('@a:b'), member('@c:d')])
  );
  await vi.waitFor(() => {
    expect(loader.members).toHaveLength(2);
  });
  emit({ type: 'members_changed', room_id: '!other:example.org', member: member('@a:b', 'X') });
  emit({ type: 'members_changed', room_id: ROOM, member: member('@a:b', 'Renamed') });
  emit({ type: 'members_changed', room_id: ROOM, member: member('@e:f', 'Joined') });

  expect(loader.members.map((entry) => [entry.user_id, entry.display_name])).toEqual([
    ['@a:b', 'Renamed'],
    ['@c:d', null],
    ['@e:f', 'Joined'],
  ]);
  expect(fetchMembers).toHaveBeenCalledOnce();
  cleanup();
});

test('reloads the members once per burst when a change carries no member', async () => {
  const { loader, fetchMembers, emit, cleanup } = setup(() => Promise.resolve([member('@a:b')]));
  await vi.waitFor(() => {
    expect(loader.members).toHaveLength(1);
  });
  vi.useFakeTimers();
  for (let i = 0; i < 5; i += 1) emit({ type: 'members_changed', room_id: ROOM, member: null });
  await vi.runAllTimersAsync();
  expect(fetchMembers).toHaveBeenCalledTimes(2);

  emit({ type: 'nicknames_changed', user_ids: ['@stranger:example.org'] });
  await vi.runAllTimersAsync();
  expect(fetchMembers).toHaveBeenCalledTimes(2);

  emit({ type: 'nicknames_changed', user_ids: ['@a:b'] });
  await vi.runAllTimersAsync();
  expect(fetchMembers).toHaveBeenCalledTimes(3);
  cleanup();
});

test('a power level change patches the loaded members', async () => {
  const { loader, cleanup } = setup(() => Promise.resolve([member('@a:b'), member('@c:d')]));
  await vi.waitFor(() => {
    expect(loader.members).toHaveLength(2);
  });
  loader.setPowerLevel('!other:example.org', '@a:b', 50);
  expect(loader.members.map((entry) => entry.power_level)).toEqual([0, 0]);

  loader.setPowerLevel(ROOM, '@a:b', 50);
  expect(loader.members.map((entry) => entry.power_level)).toEqual([50, 0]);
  cleanup();
});
