// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CallSession } from '#lib/features/call/call-session.svelte.js';
import type { OpenRoomSearch } from '#lib/features/room/room-panels.svelte.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import type { AppLayout } from '#lib/ui/app-layout.svelte.js';

import { trackAppShortcuts } from './app-shortcuts.svelte.js';
import { publishVisibleRoomOrder } from './visible-rooms.svelte.js';

const { focusRoom } = vi.hoisted(() => ({ focusRoom: vi.fn(() => Promise.resolve()) }));

vi.mock('#lib/features/room/room-navigation.js', () => ({
  backToRoomList: vi.fn(),
  contextSearchPath: vi.fn(),
  createRoomPath: vi.fn(),
  trackRouteFocus: () => focusRoom,
}));
vi.mock('#lib/rooms/last-room.js', () => ({
  restoredRoomPath: (_rooms: unknown, roomId: string) => roomId,
}));

const call = {
  active: false,
  mediaReady: true,
  desktopShortcutStatus: 'inactive',
  toggleMicrophone: vi.fn(),
  leave: vi.fn(),
};
const rooms = ['!one', '!two', '!three'].map((room_id) => ({
  room_id,
  state: 'joined',
  room_kind: 'room',
}));
const unread = new Set(['!one', '!three']);
let stop: () => void;

function press(code: string, init: KeyboardEventInit): void {
  const key = code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
  window.dispatchEvent(new KeyboardEvent('keydown', { code, key, cancelable: true, ...init }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux');
  call.active = false;
  publishVisibleRoomOrder(['!one', '!two', '!three'], null);
  stop = $effect.root(() => {
    trackAppShortcuts({
      core: {} as CoreClient,
      roomList: {
        rooms,
        badgeUnreadFor: (room: { room_id: string }) => ({
          unread: unread.has(room.room_id) ? 1 : 0,
          highlight: 0,
        }),
      } as unknown as RoomList,
      callSession: call as unknown as CallSession,
      openRoomSearch: {} as OpenRoomSearch,
      appLayout: {} as AppLayout,
      openRoomId: () => '!two',
    });
  });
  flushSync();
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

test('room shortcuts move from the open room', () => {
  press('ArrowDown', { altKey: true });
  expect(focusRoom).toHaveBeenLastCalledWith('!three');
  press('ArrowUp', { altKey: true });
  expect(focusRoom).toHaveBeenLastCalledWith('!one');
});

test('unread shortcuts skip read rooms and wrap around', () => {
  unread.delete('!three');
  press('ArrowDown', { altKey: true, shiftKey: true });
  expect(focusRoom).toHaveBeenLastCalledWith('!one');
  unread.add('!three');
  press('ArrowDown', { altKey: true, shiftKey: true });
  expect(focusRoom).toHaveBeenLastCalledWith('!three');
  press('ArrowUp', { altKey: true, shiftKey: true });
  expect(focusRoom).toHaveBeenLastCalledWith('!one');
});

test('call shortcuts do nothing outside a call', () => {
  press('KeyM', { ctrlKey: true, shiftKey: true });
  press('KeyH', { ctrlKey: true, shiftKey: true });
  expect(call.toggleMicrophone).not.toHaveBeenCalled();
  expect(call.leave).not.toHaveBeenCalled();

  call.active = true;
  press('KeyM', { ctrlKey: true, shiftKey: true });
  press('KeyH', { ctrlKey: true, shiftKey: true });
  expect(call.toggleMicrophone).toHaveBeenCalledOnce();
  expect(call.leave).toHaveBeenCalledOnce();
});
