import { createContext } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import type {
  PinReadStateView,
  PinnedViewChange,
  SubscriptionId,
  TimelineItemView,
} from '#src/generated/protocol';

import type { EventItems } from './messages/event-items.svelte.js';

type RoomPinCore = Pick<CoreClient, 'rpc' | 'subscribeEvents'>;

export class RoomPins {
  pinnedIds = $state.raw<readonly string[]>([]);
  unread = $state(0);
  fresh = $state.raw<ReadonlySet<string>>(new SvelteSet());
  entries = $state.raw<ReadonlyMap<string, TimelineItemView>>(new SvelteMap());
  settled = $state.raw<ReadonlySet<string>>(new SvelteSet());
  /** Until the core has the list. */
  loading = $state(false);
  /** The room the list belongs to, once the core has sent it. */
  roomId = $state<string | null>(null);
  ordered = $derived([...this.pinnedIds].reverse());

  #subscription: SubscriptionId | null = null;

  constructor(
    private readonly core: RoomPinCore,
    private readonly eventItems: Pick<EventItems, 'put'>,
    target: () => string
  ) {
    $effect(() => {
      const roomId = target();
      this.#reset();
      if (!roomId) return;
      this.loading = true;
      return openView(core, {
        open: () => core.rpc.timeline.subscribePins({ room_id: roomId }),
        select: (event) =>
          event.type === 'pinned_view_diff'
            ? { subscription: event.subscription, diffs: event.changes }
            : null,
        opened: (opened, held) => {
          this.#subscription = opened.subscription;
          this.roomId = roomId;
          this.#applyPins(opened.pins);
          this.#apply(roomId, held);
          this.loading = false;
        },
        update: (changes) => {
          this.#apply(roomId, changes);
        },
        failed: (error) => {
          console.debug('[sable room] pins unavailable', error);
          this.loading = false;
        },
      });
    });
  }

  resolveRange(start: number, stop: number): void {
    const subscription = this.#subscription;
    if (subscription === null) return;
    const missing = this.ordered
      .slice(Math.max(0, start), stop + 1)
      .some((id) => !this.settled.has(id));
    if (!missing) return;
    this.core.rpc.timeline
      .resolvePins({ subscription, start: Math.max(0, start), stop })
      .catch((error: unknown) => {
        console.debug('[sable room] pins not resolved', error);
      });
  }

  markSeen(): void {
    const roomId = this.roomId;
    if (roomId === null || this.pinnedIds.length === 0) return;
    this.core.rpc.timeline
      .markPinsSeen({ room_id: roomId, pinned_ids: [...this.pinnedIds] })
      .catch((error: unknown) => {
        console.debug('[sable room] pin marker not stored', error);
      });
  }

  async unpin(roomId: string, eventId: string): Promise<void> {
    await this.core.rpc.timeline.setPinned({ room_id: roomId, event_id: eventId, pinned: false });
  }

  #reset(): void {
    this.#subscription = null;
    this.roomId = null;
    this.loading = false;
    this.pinnedIds = [];
    this.unread = 0;
    this.fresh = new SvelteSet();
    this.entries = new SvelteMap();
    this.settled = new SvelteSet();
  }

  #apply(roomId: string, changes: readonly PinnedViewChange[]): void {
    for (const change of changes) {
      if (change.op === 'pins') {
        this.#applyPins(change.pins);
        continue;
      }
      const pinned = this.pinnedIds;
      const listed = { has: (id: string) => pinned.includes(id) };
      const items = change.items.filter((item) => item.event_id && listed.has(item.event_id));
      if (items.length > 0) {
        this.entries = new SvelteMap([
          ...this.entries,
          ...items.map((item) => [item.event_id as string, item] as const),
        ]);
        this.eventItems.put(roomId, items);
      }
      this.settled = new SvelteSet([
        ...this.settled,
        ...change.settled.filter((id) => listed.has(id)),
      ]);
    }
  }

  #applyPins(pins: PinReadStateView): void {
    const listed = { has: (id: string) => pins.pinned_ids.includes(id) };
    this.pinnedIds = pins.pinned_ids;
    this.unread = pins.unread;
    this.fresh = new SvelteSet(pins.fresh_ids);
    if ([...this.entries.keys()].some((id) => !listed.has(id))) {
      this.entries = new SvelteMap([...this.entries].filter(([id]) => listed.has(id)));
    }
    if ([...this.settled].some((id) => !listed.has(id))) {
      this.settled = new SvelteSet([...this.settled].filter((id) => listed.has(id)));
    }
  }
}

export const [useRoomPins, provideRoomPins] = createContext<RoomPins>();
