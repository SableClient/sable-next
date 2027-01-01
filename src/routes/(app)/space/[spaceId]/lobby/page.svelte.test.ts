// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

const mounted = vi.hoisted(() => [] as string[]);

vi.mock('$app/state', () => {
  let spaceId = $state('!a:example.org');
  return {
    page: {
      url: new URL('http://localhost/space/!a:example.org/lobby'),
      state: {},
      get params() {
        return { spaceId };
      },
    },
    open(id: string) {
      spaceId = id;
    },
  };
});
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => ({
    rooms: [
      {
        room_id: '!a:example.org',
        canonical_alias: '#a:example.org',
        room_kind: 'space',
        state: 'joined',
      },
      { room_id: '!b:example.org', canonical_alias: null, room_kind: 'space', state: 'joined' },
    ] as RoomListItemView[],
    ready: true,
  }),
}));
vi.mock('#lib/features/room/spaces/SpaceLobby.svelte', () => ({
  default: (_anchor: unknown, props: { space: RoomListItemView }) => {
    mounted.push(props.space.room_id);
  },
}));

import * as appState from '$app/state';

import LobbyPage from './+page.svelte';

const { open } = appState as unknown as { open: (id: string) => void };

test('another space starts from a fresh lobby, the same space by its alias does not', () => {
  render(LobbyPage);
  expect(mounted).toEqual(['!a:example.org']);

  open('#a:example.org');
  flushSync();
  expect(mounted).toEqual(['!a:example.org']);

  open('!b:example.org');
  flushSync();
  expect(mounted).toEqual(['!a:example.org', '!b:example.org']);
});
