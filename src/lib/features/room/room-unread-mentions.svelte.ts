import { InboxFeed, type InboxFeedCore } from '#lib/features/inbox/inbox-feed.svelte.js';
import { timelineMentions } from '#lib/features/inbox/inbox.js';
import { firstRoomSettled } from '#lib/rooms/first-room-gate.js';

const UNREAD_MENTION_LIMIT = 1000;

export class RoomUnreadMentions {
  #feed: InboxFeed;
  ids: string[];

  constructor(core: InboxFeedCore, roomId: () => string) {
    this.#feed = $derived(new InboxFeed(core, roomId()));
    this.ids = $derived(timelineMentions(this.#feed.items));
    $effect(() => {
      const feed = this.#feed;
      let disposed = false;
      void firstRoomSettled.then(() => {
        if (!disposed) feed.open('mentions', false, UNREAD_MENTION_LIMIT);
      });
      return () => {
        disposed = true;
        feed.dispose();
      };
    });
  }
}
