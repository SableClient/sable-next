import { afterEach, expect, test, vi } from 'vitest';

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { roomView } from '#lib/test-support/room-views.js';
import { toasts } from '#lib/ui/toasts.svelte.js';
import type {
  CoreEvent,
  NotificationModeView,
  RoomListItemView,
  SpaceNotificationsView,
} from '#src/generated/protocol';

import { setNotificationMode, spaceNotifications } from './space-notifications.svelte.js';

function room(
  room_id: string,
  rule: NotificationModeView | null,
  overrides: Partial<RoomListItemView> = {}
): RoomListItemView {
  return roomView({
    room_id,
    display_name: room_id,
    notification: { room: rule, default: 'mentions' },
    ...overrides,
  });
}

async function started(notifications: SpaceNotificationsView) {
  const core = createCoreStub();
  let emit: (event: CoreEvent) => void = () => {};
  core.subscribeEvents.mockImplementation((listener) => {
    emit = listener;
    return () => {};
  });
  core.rpc.account.subscribeSpaceNotifications.mockResolvedValue({
    subscription: 1,
    notifications,
  });
  core.rpc.timeline.unsubscribe.mockResolvedValue(null);
  spaceNotifications.start(core as unknown as CoreClient);
  await vi.waitFor(() => {
    expect(spaceNotifications.loaded).toBe(true);
  });
  return {
    core,
    push: (next: SpaceNotificationsView) => {
      emit({ type: 'space_notifications_view_changed', subscription: 1, notifications: next });
    },
  };
}

afterEach(() => {
  spaceNotifications.stop();
});

test('custom rooms are the spaces with a mode and the rooms that differ from theirs', async () => {
  const { push } = await started({ spaces: [], exempt_rooms: [], rooms: [] });
  push({
    spaces: [{ space_id: '!space', mode: 'mute' }],
    exempt_rooms: ['!exempt'],
    rooms: ['!space', '!following', '!own', '!exempt'].map((room_id) => ({
      room_id,
      mode: 'mute',
    })),
  });

  const custom = spaceNotifications.custom([
    room('!space', null, { room_kind: 'space' }),
    room('!following', 'mute'),
    room('!own', 'all'),
    room('!exempt', 'mute'),
    room('!alone', 'mentions'),
    room('!default', null),
    room('!left', 'all', { state: 'left' }),
  ]);

  expect(custom.map(({ room, mode }) => [room.room_id, mode])).toEqual([
    ['!space', 'mute'],
    ['!own', 'all'],
    ['!exempt', 'mute'],
    ['!alone', 'mentions'],
  ]);
});

test('changing a space mode says how many rooms it moved and can be undone', async () => {
  const { core } = await started({
    spaces: [{ space_id: '!space', mode: 'all' }],
    exempt_rooms: [],
    rooms: [],
  });
  core.rpc.account.setSpaceNotification.mockResolvedValue(2);
  const undoable = vi.spyOn(toasts, 'undoable');

  await setNotificationMode(
    core as unknown as CoreClient,
    room('!space', null, { room_kind: 'space' }),
    'mute'
  );

  expect(core.rpc.account.setSpaceNotification).toHaveBeenCalledWith({
    space_id: '!space',
    mode: 'mute',
  });
  expect(undoable).toHaveBeenCalledWith(
    '!space and 2 rooms in it now use Mute',
    expect.objectContaining({ label: 'Undo' })
  );
  undoable.mock.calls[0][1].onUndo();
  expect(core.rpc.account.setSpaceNotification).toHaveBeenLastCalledWith({
    space_id: '!space',
    mode: 'all',
  });
  undoable.mockRestore();
});
