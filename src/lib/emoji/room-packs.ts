import QuickLRU from 'quick-lru';
import { createSubscriber } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openLatest } from '#lib/core/view-subscription.js';
import type { ImagePackView, PacksStateView } from '#src/generated/protocol';

type PacksCore = Pick<CoreClient, 'rpc' | 'accountRevision' | 'subscribeEvents'>;

const MAX_ROOMS = 64;
const CLOSE_DELAY_MS = 60_000;

/** The image packs usable in a room, kept current while an effect reads them. */
export class RoomPacks {
  #packs: ImagePackView[] = [];
  #state: PacksStateView = 'stored';
  #update = (): void => {};
  #close: (() => void) | undefined;
  #closing: ReturnType<typeof setTimeout> | undefined;
  readonly #follow: () => void;

  constructor(
    private readonly core: PacksCore,
    private readonly roomId: string | null
  ) {
    this.#follow = createSubscriber((update) => {
      this.#update = update;
      clearTimeout(this.#closing);
      this.#close ??= this.#open();
      return () => {
        this.#closing = setTimeout(
          () => {
            this.#close?.();
            this.#close = undefined;
          },
          this.roomId ? CLOSE_DELAY_MS : 0
        );
      };
    });
  }

  get packs(): ImagePackView[] {
    this.#follow();
    return this.#packs;
  }

  get state(): PacksStateView {
    this.#follow();
    return this.#state;
  }

  retry(): void {
    if (!this.#close || (this.#state !== 'incomplete' && this.#state !== 'failed')) return;
    this.#close();
    this.#close = this.#open();
    this.#update();
  }

  #open(): () => void {
    if (this.#state !== 'loaded') this.#state = 'stored';
    return openLatest(this.core, {
      open: () => this.core.rpc.packs.subscribe({ room_id: this.roomId }),
      select: (event) => (event.type === 'image_packs_view' ? event : null),
      show: ({ packs, state }) => {
        if (state === 'stored' && (this.#state === 'loaded' || this.#packs.length > 0)) return;
        this.#show(state === 'failed' && this.#packs.length > 0 ? this.#packs : packs, state);
      },
      failed: (error) => {
        console.warn('[sable emotes] image packs unavailable', error);
        this.#show(this.#packs, 'failed');
      },
    });
  }

  #show(packs: ImagePackView[], state: PacksStateView): void {
    this.#packs = packs;
    this.#state = state;
    this.#update();
  }
}

const caches = new WeakMap<object, QuickLRU<string, RoomPacks>>();

/** An empty `roomId` gives the packs of every room. */
export function roomPacks(core: PacksCore, roomId: string): RoomPacks {
  let rooms = caches.get(core);
  if (!rooms) {
    rooms = new QuickLRU({ maxSize: MAX_ROOMS });
    caches.set(core, rooms);
  }
  const key = `${String(core.accountRevision)}\n${roomId}`;
  let packs = rooms.get(key);
  if (!packs) {
    packs = new RoomPacks(core, roomId || null);
    rooms.set(key, packs);
  }
  return packs;
}
