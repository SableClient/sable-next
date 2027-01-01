import { beforeEach, expect, test, vi } from 'vitest';

import { goto } from '$app/navigation';
import type { CoreClient } from '#lib/core/client.svelte.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';

import { CallAnswering } from './call-answering.svelte.js';
import type { CallSession } from './call-session.svelte.js';
import type { IncomingCall } from './incoming-calls.svelte.js';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('#lib/rooms/permalink.js', () => ({
  roomSectionPath: (_rooms: unknown, roomId: string) => `/rooms/${roomId}`,
}));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  afterOverlayPops: () => Promise.resolve(),
}));

const decline = vi.fn(() => Promise.resolve());
const switchTo = vi.fn(() => Promise.resolve());
const ringing = {
  roomId: '!dm',
  notificationEventId: '$ring',
  hasVideo: true,
} as IncomingCall;
let calls: CallAnswering;

beforeEach(() => {
  vi.clearAllMocks();
  calls = new CallAnswering(
    { rpc: { calls: { decline } } } as unknown as CoreClient,
    { rooms: [] } as unknown as RoomList,
    { switchTo } as unknown as CallSession
  );
});

test('answering a ringing call from its notification keeps its video', async () => {
  calls.incoming.calls = [ringing];
  calls.fromNotification('!dm', '$ring', 'answer');

  expect(switchTo).toHaveBeenCalledExactlyOnceWith(
    '!dm',
    expect.objectContaining({ camera: true })
  );
  expect(calls.incoming.calls).toEqual([]);
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledExactlyOnceWith('/rooms/!dm');
  });
});

test('answering a call the app has not seen yet joins without video', () => {
  calls.fromNotification('!dm', '$other', 'answer');

  expect(goto).toHaveBeenCalledExactlyOnceWith('/rooms/!dm');
  expect(switchTo).toHaveBeenCalledExactlyOnceWith(
    '!dm',
    expect.objectContaining({ camera: false })
  );
});

test.each([
  ['a ringing call', [ringing]],
  ['a call the app has not seen yet', []],
])('declining %s from its notification does not join it', (_name, listed) => {
  calls.incoming.calls = listed;
  calls.fromNotification('!dm', '$ring', 'decline');

  expect(decline).toHaveBeenCalledExactlyOnceWith({
    room_id: '!dm',
    notification_event_id: '$ring',
  });
  expect(switchTo).not.toHaveBeenCalled();
  expect(goto).not.toHaveBeenCalled();
});
