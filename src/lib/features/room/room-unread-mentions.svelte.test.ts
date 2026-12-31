// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { expect, test, vi } from 'vitest';
import type { InboxItemView } from '#src/generated/protocol';
import { settleFirstRoom } from '#lib/rooms/first-room-gate.js';
import { RoomUnreadMentions } from './room-unread-mentions.svelte.js';

settleFirstRoom();

async function settle(): Promise<void> {
  flushSync();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('each room opens its own unread mentions and closes them when left', async () => {
  let subscription = 0;
  const subscribeInbox = vi.fn(({ room_id }: { room_id: string }) =>
    Promise.resolve({
      subscription: ++subscription,
      items: [{ event_id: `$${room_id}`, ts: 1, thread_root: null } as InboxItemView],
      status: { has_more: false, checking: false, checked: true, failed: false },
    })
  );
  const unsubscribe = vi.fn(() => Promise.resolve(null));
  const core = {
    rpc: { notifications: { subscribeInbox }, timeline: { unsubscribe } },
    subscribeEvents: () => () => {},
  };
  let roomId = $state('!a');
  let mentions!: RoomUnreadMentions;
  const cleanup = $effect.root(() => {
    mentions = new RoomUnreadMentions(core as never, () => roomId);
  });
  await settle();
  expect(mentions.ids).toEqual(['$!a']);

  roomId = '!b';
  await settle();
  expect(mentions.ids).toEqual(['$!b']);
  expect(unsubscribe).toHaveBeenCalledExactlyOnceWith({ subscription: 1 });

  cleanup();
  expect(unsubscribe).toHaveBeenLastCalledWith({ subscription: 2 });
  expect(subscribeInbox).toHaveBeenCalledTimes(2);
});
