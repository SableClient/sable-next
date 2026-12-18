// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { flushed } from '#lib/ui/flushed.js';

import type { RoomListItemView } from '#src/generated/protocol';

const rendered = vi.hoisted(() => [] as { kind: string; roomId: string; extra: unknown }[]);
const roomList = vi.hoisted(() => ({ ready: true }));

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { page, visit } from '#lib/test-support/app-state.js';
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => ({
    rooms: [],
    get ready() {
      return roomList.ready;
    },
  }),
}));
vi.mock('./RoomView.svelte', () => ({
  default: (_anchor: unknown, props: { roomId: string; room?: unknown }) => {
    rendered.push({ kind: 'view', roomId: props.roomId, extra: props.room });
  },
}));
vi.mock('./discovery/JoinBeforeNavigate.svelte', () => ({
  default: (_anchor: unknown, props: { roomId: string; via: string[] }) => {
    rendered.push({ kind: 'join', roomId: props.roomId, extra: props.via });
  },
}));

import { core } from '#lib/core/__mocks__/context.js';
import { goto, resetNavigation } from '#lib/test-support/app-navigation.js';

import RoomPage from './RoomPage.svelte';

beforeEach(() => {
  visit('/rooms/!old:example.org?via=example.org', { roomId: '!old:example.org' });
});

afterEach(() => {
  rendered.length = 0;
  roomList.ready = true;
  resetNavigation();
  Reflect.deleteProperty(page.state, 'restoredRoom');
  Reflect.deleteProperty(core, 'sync');
});

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
    await flushed();
  }
}

test('a joined room the list filters out still opens', async () => {
  const room = { room_id: '!old:example.org', state: 'joined' } as RoomListItemView;
  const roomListItem = vi.fn(() => Promise.resolve(room));
  Object.assign(core.rpc.rooms, { listItem: roomListItem });
  render(RoomPage);
  await settle();

  expect(roomListItem).toHaveBeenCalledWith({ room_id: '!old:example.org' });
  expect(rendered.at(-1)).toEqual({ kind: 'view', roomId: '!old:example.org', extra: room });
});

test('a room we are not in goes through the join, with its via', async () => {
  Object.assign(core.rpc.rooms, {
    listItem: vi.fn(() => Promise.reject(new Error('unknown_room'))),
  });
  render(RoomPage);
  await settle();

  expect(rendered.at(-1)).toEqual({
    kind: 'join',
    roomId: '!old:example.org',
    extra: ['example.org'],
  });
});

test('a room we left goes through the join', async () => {
  const room = { room_id: '!old:example.org', state: 'left' } as RoomListItemView;
  Object.assign(core.rpc.rooms, { listItem: vi.fn(() => Promise.resolve(room)) });
  render(RoomPage);
  await settle();

  expect(rendered.at(-1)?.kind).toBe('join');
});

test.each([
  ['live', ['/rooms']],
  ['syncing', []],
])(
  'a room restored on startup that the %s sync shows as left is left for the room list',
  async (state, expected) => {
    page.state.restoredRoom = true;
    Object.assign(core, { sync: { state } });
    const room = { room_id: '!old:example.org', state: 'left' } as RoomListItemView;
    Object.assign(core.rpc.rooms, { listItem: vi.fn(() => Promise.resolve(room)) });
    render(RoomPage);
    await settle();

    expect(goto.mock.calls.map(([href]) => href)).toEqual(expected);
  }
);

test('a room we left goes through the join when it was not restored', async () => {
  Object.assign(core, { sync: { state: 'live' } });
  const room = { room_id: '!old:example.org', state: 'left' } as RoomListItemView;
  Object.assign(core.rpc.rooms, { listItem: vi.fn(() => Promise.resolve(room)) });
  render(RoomPage);
  await settle();

  expect(goto).not.toHaveBeenCalled();
  expect(rendered.at(-1)?.kind).toBe('join');
});

test('an alias waits for the room list rather than opening with the alias', async () => {
  visit('/rooms/%23next:example.org', { roomId: '#next:example.org' });
  roomList.ready = false;
  render(RoomPage);
  await settle();

  expect(rendered).toEqual([]);
});

test('a space opened as a room is sent to its lobby', async () => {
  const space = {
    room_id: '!old:example.org',
    state: 'joined',
    room_kind: 'space',
  } as RoomListItemView;
  Object.assign(core.rpc.rooms, { listItem: vi.fn(() => Promise.resolve(space)) });
  render(RoomPage);
  await settle();

  expect(goto).toHaveBeenCalledWith(expect.stringMatching(/\/space\/.+\/lobby$/), {
    replace: true,
  });
  expect(rendered.at(-1)?.kind).not.toBe('view');
});

test('the event timeline opens a space as a normal room', async () => {
  visit('/rooms/!old:example.org?timeline=events', { roomId: '!old:example.org' });
  const space = {
    room_id: '!old:example.org',
    state: 'joined',
    room_kind: 'space',
  } as RoomListItemView;
  Object.assign(core.rpc.rooms, { listItem: vi.fn(() => Promise.resolve(space)) });
  render(RoomPage);
  await settle();

  expect(goto).not.toHaveBeenCalled();
  expect(rendered.at(-1)).toEqual({ kind: 'view', roomId: '!old:example.org', extra: space });
});

test('on the mobile layout the room mounts a frame after the route, behind the drawer slide', async () => {
  const { happyDOM } = window as unknown as {
    happyDOM: { setViewport: (viewport: { width: number }) => void };
  };
  happyDOM.setViewport({ width: 400 });
  const room = { room_id: '!old:example.org', state: 'joined' } as RoomListItemView;
  Object.assign(core.rpc.rooms, { listItem: vi.fn(() => Promise.resolve(room)) });
  render(RoomPage);
  await settle();

  expect(rendered.filter((entry) => entry.kind === 'view')).toEqual([]);

  await vi.waitFor(() => {
    expect(rendered.at(-1)).toEqual({ kind: 'view', roomId: '!old:example.org', extra: room });
  });
  happyDOM.setViewport({ width: 1024 });
});
