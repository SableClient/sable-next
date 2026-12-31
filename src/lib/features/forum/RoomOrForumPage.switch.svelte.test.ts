// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

const mounted = vi.hoisted(() => [] as string[]);

vi.mock('$app/state', () => {
  let roomId = $state('!a:example.org');
  return {
    page: {
      url: new URL('http://localhost/rooms/!a:example.org'),
      state: {},
      get params() {
        return { roomId };
      },
    },
    open(id: string) {
      roomId = id;
    },
  };
});
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => ({
    rooms: [
      { room_id: '!a:example.org', canonical_alias: '#a:example.org', room_kind: 'forum' },
      { room_id: '!b:example.org', canonical_alias: null, room_kind: 'forum' },
    ] as RoomListItemView[],
    ready: true,
  }),
}));
vi.mock('#lib/features/room/RoomPage.svelte', () => ({ default: () => {} }));
vi.mock('#lib/features/calendar/CalendarPage.svelte', () => ({ default: () => {} }));
vi.mock('#lib/features/search/SearchView.svelte', () => ({ default: () => {} }));
vi.mock('./ForumPage.svelte', () => ({
  default: (_anchor: unknown, props: { roomId: string }) => {
    mounted.push(props.roomId);
  },
}));

import * as appState from '$app/state';

import RoomOrForumPage from './RoomOrForumPage.svelte';

const { open } = appState as unknown as { open: (id: string) => void };

test('another forum starts from a fresh page, the same forum by its alias does not', () => {
  render(RoomOrForumPage);
  expect(mounted).toEqual(['!a:example.org']);

  open('#a:example.org');
  flushSync();
  expect(mounted).toEqual(['!a:example.org']);

  open('!b:example.org');
  flushSync();
  expect(mounted).toEqual(['!a:example.org', '!b:example.org']);
});
