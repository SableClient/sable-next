import { createContext } from 'svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import type { BookmarkView } from '#src/generated/protocol';

export type BookmarksCore = Pick<CoreClient, 'rpc' | 'accountRevision' | 'subscribeEvents'>;

function bookmarkKey(roomId: string, eventId: string): string {
  return `${roomId}|${eventId}`;
}

function bookmarkKeys(entries: readonly BookmarkView[]): ReadonlySet<string> {
  return new Set(entries.map((entry) => bookmarkKey(entry.room_id, entry.event_id)));
}

export class Bookmarks {
  entries = $state.raw<readonly BookmarkView[]>([]);
  readonly #keys = $derived(bookmarkKeys(this.entries));
  #close: (() => void) | undefined;
  #revision = -1;

  constructor(private readonly core: BookmarksCore) {}

  has(roomId: string, eventId: string | null | undefined): boolean {
    return (
      eventId !== null && eventId !== undefined && this.#keys.has(bookmarkKey(roomId, eventId))
    );
  }

  load(): void {
    const revision = this.core.accountRevision;
    if (this.#close && revision === this.#revision) return;
    this.#close?.();
    this.#revision = revision;
    this.entries = [];
    this.#close = openView(this.core, {
      open: () => this.core.rpc.account.subscribeBookmarks({}),
      select: (event) =>
        event.type === 'bookmarks_view_changed'
          ? { subscription: event.subscription, diffs: [event.bookmarks] }
          : null,
      opened: ({ bookmarks }, held) => {
        this.entries = held.at(-1) ?? bookmarks;
      },
      update: (changes) => {
        this.entries = changes[changes.length - 1];
      },
      failed: (error) => {
        console.warn('[sable timeline] bookmarks unavailable', error);
        this.#close = undefined;
      },
    });
  }

  dispose(): void {
    this.#close?.();
    this.#close = undefined;
  }

  toggle(roomId: string, eventId: string): Promise<void> {
    return this.set(roomId, eventId, !this.has(roomId, eventId));
  }

  async set(roomId: string, eventId: string, bookmarked: boolean): Promise<void> {
    const saved = await this.core.rpc.account.setBookmark({
      room_id: roomId,
      event_id: eventId,
      bookmarked,
      now_ms: Date.now(),
    });
    // The answer can overtake the pushed list, and the caller moves the focus right after it.
    if (!saved) {
      const key = bookmarkKey(roomId, eventId);
      this.entries = this.entries.filter(
        (entry) => bookmarkKey(entry.room_id, entry.event_id) !== key
      );
    }
  }
}

export const [useBookmarks, provideBookmarks] = createContext<Bookmarks>();
