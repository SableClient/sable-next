import { expect, test, vi } from 'vitest';

import type { CoreEvent, RoomPermissionsView } from '#src/generated/protocol';

import { RoomPermissions } from './room-permissions.svelte.js';

function view(canPin: boolean): RoomPermissionsView {
  return {
    own_power_level: canPin ? 100 : 0,
    can_post: true,
    can_react: true,
    can_redact_own: true,
    can_redact_others: false,
    can_invite: true,
    can_kick: false,
    can_ban: false,
    can_change_settings: false,
    can_pin: canPin,
    can_change_join_rule: false,
    can_change_power_levels: false,
    can_manage_children: false,
  };
}

function fixture() {
  const listeners: ((event: CoreEvent) => void)[] = [];
  const permissions = vi.fn((_params: { room_id: string }) => Promise.resolve(view(false)));
  const core = {
    session: { account_id: 'one' },
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      listeners.push(listener);
      return () => void listeners.splice(listeners.indexOf(listener), 1);
    },
    rpc: { members: { permissions } },
  };
  const store = new RoomPermissions(
    core as unknown as ConstructorParameters<typeof RoomPermissions>[0]
  );
  const emit = (event: CoreEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { core, permissions, store, emit };
}

test('a power level change reloads a room that was loaded and keeps the old answer meanwhile', async () => {
  const { permissions, store, emit } = fixture();
  await store.load('!room');
  const pending = Promise.withResolvers<RoomPermissionsView>();
  permissions.mockReturnValueOnce(pending.promise);

  emit({ type: 'power_levels_changed', room_id: '!room' });
  expect(permissions).toHaveBeenLastCalledWith({ room_id: '!room' });
  expect(store.get('!room')?.can_pin).toBe(false);

  pending.resolve(view(true));
  await vi.waitFor(() => {
    expect(store.get('!room')?.can_pin).toBe(true);
  });
});

test('a power level change in a room nobody loaded asks for nothing', () => {
  const { permissions, emit } = fixture();
  emit({ type: 'power_levels_changed', room_id: '!other' });
  expect(permissions).not.toHaveBeenCalled();
});

test('an older answer does not replace a newer one', async () => {
  const { permissions, store } = fixture();
  const older = Promise.withResolvers<RoomPermissionsView>();
  permissions.mockReturnValueOnce(older.promise);
  const first = store.load('!room');
  await store.load('!room');
  permissions.mockResolvedValueOnce(view(true));
  await store.load('!room');
  older.resolve(view(false));
  await first;

  expect(store.get('!room')?.can_pin).toBe(true);
});

test('each account keeps its own answers', async () => {
  const { core, permissions, store } = fixture();
  permissions.mockResolvedValueOnce(view(true));
  await store.load('!room');
  core.session = { account_id: 'two' };

  expect(store.get('!room')).toBeNull();
});
