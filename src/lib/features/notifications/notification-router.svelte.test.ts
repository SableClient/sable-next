// @vitest-environment happy-dom
import { flushSync, tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { goto } from '$app/navigation';
import type { CoreClient } from '#lib/core/client.svelte.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';

import { NotificationRouter } from './notification-router.svelte.js';

const { accept, decline } = vi.hoisted(() => ({ accept: vi.fn(), decline: vi.fn() }));

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('svelte', async (original) => ({ ...(await original<object>()), onDestroy: vi.fn() }));
vi.mock('#lib/rooms/invites.svelte.js', () => ({
  InviteActions: class {
    accept = accept;
    decline = decline;
  },
}));

const ROOM = '!room:example.org';
const USER = '@me:example.org';
const answerCall = vi.fn();
const worker = new EventTarget();
let room: { room_id: string; state: string };
const account = { account_id: 'account', user_id: USER };
const core = $state({ status: 'ready', accounts: [account], session: account });
let stop: () => void;

function receive(data: object): void {
  worker.dispatchEvent(new MessageEvent('message', { data }));
  flushSync();
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  room = { room_id: ROOM, state: 'joined' };
  core.status = 'ready';
  stop = $effect.root(() => {
    new NotificationRouter(
      core as unknown as CoreClient,
      {
        rooms: [room],
        start: () => Promise.resolve(),
        whenListed: () => Promise.resolve(),
      } as unknown as RoomList,
      answerCall
    ).track();
  });
  flushSync();
});

afterEach(() => {
  stop();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

test('a clicked notification opens its room at the event once the client is ready', async () => {
  core.status = 'starting';
  receive({ type: 'sable:open-room', roomId: ROOM, userId: USER, eventId: '$event' });
  await tick();
  expect(goto).not.toHaveBeenCalled();

  core.status = 'ready';
  flushSync();
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('room'), {
      state: { notified: '$event' },
    });
  });
});

test('an invite is answered only while it is still pending', async () => {
  const message = { type: 'sable:invite-action', roomId: ROOM, userId: USER, outcome: 'accept' };
  receive(message);
  await new Promise((done) => setTimeout(done));
  expect(accept).not.toHaveBeenCalled();

  room.state = 'invited';
  receive(message);
  await vi.waitFor(() => {
    expect(accept).toHaveBeenCalledExactlyOnceWith(room);
  });

  receive({ ...message, outcome: 'decline' });
  await vi.waitFor(() => {
    expect(decline).toHaveBeenCalledExactlyOnceWith(room);
  });
});

test('a call action answers the call it names', async () => {
  receive({
    type: 'sable:call-action',
    roomId: ROOM,
    userId: USER,
    eventId: '$call',
    outcome: 'decline',
  });
  await vi.waitFor(() => {
    expect(answerCall).toHaveBeenCalledExactlyOnceWith(ROOM, '$call', 'decline');
  });
});
