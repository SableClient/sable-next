// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import type { InboxItemView, RoomListItemView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => roomList,
}));
vi.mock('#lib/features/room/messages/event-items.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEventItems: () => ({ get: () => null, pending: () => false }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import { RoomList } from '#lib/rooms/room-list.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import NotificationList from './NotificationList.svelte';

const roomList = new RoomList(core as unknown as CoreClient);
const opened = (items: InboxItemView[]) => ({
  subscription: 1,
  items,
  status: { has_more: false, checking: false, checked: true, failed: false },
});
const subscribeInbox = vi.fn(() => Promise.resolve(opened([])));
Object.assign(core.rpc.notifications, {
  subscribeInbox,
});

function room(id: string, patch: Partial<RoomListItemView> = {}): RoomListItemView {
  return withCounts({
    room_id: id,
    name: id,
    state: 'joined',
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    ...patch,
  } as RoomListItemView);
}

async function settle(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  roomList.rooms = [room('!a:example.org'), room('!b:example.org')];
});

test.each([
  ['on', null, 'public', true],
  ['off', null, 'invite', false],
  ['private', null, 'public', false],
  ['on', 'off', 'invite', false],
  ['off', 'on', 'public', true],
] as const)(
  "with media previews %s and the room's own %s, a custom emote in a %s room notification shows as an image: %s",
  async (level, roomLevel, joinRule, image) => {
    setPreference('mediaAutoLoad', level);
    onTestFinished(() => {
      setPreference('mediaAutoLoad', 'on');
      subscribeInbox.mockResolvedValue(opened([]));
    });
    roomList.rooms = [room('!a:example.org', { join_rule: joinRule, media_previews: roomLevel })];
    subscribeInbox.mockResolvedValue(
      opened([
        {
          room_id: '!a:example.org',
          event_id: '$e',
          ts: 1,
          sender: '@bob:example.org',
          sender_name: 'Bob',
          body: 'hi :blob:',
          emotes: [{ alt: ':blob:', source: 'mxc://example.org/blob', offset: 3 }],
          highlight: false,
          is_direct: false,
          encrypted: false,
          read: false,
          thread_root: null,
          reply: false,
        },
      ])
    );
    render(NotificationList, { filter: 'all', onFilter: vi.fn() });
    await settle();

    expect(document.querySelector('.preview')).not.toBeNull();
    expect(document.querySelector('.preview .preview-emote') !== null).toBe(image);
  }
);
