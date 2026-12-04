import { SvelteMap } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { RoomPermissionsView } from '#src/generated/protocol';

type PermissionsCore = Pick<CoreClient, 'session' | 'subscribeEvents'> & {
  rpc: { members: Pick<CoreClient['rpc']['members'], 'permissions'> };
};

export class RoomPermissions {
  readonly #views = new SvelteMap<string, RoomPermissionsView>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache nothing renders from
  readonly #requests = new Map<string, number>();

  constructor(private readonly core: PermissionsCore) {
    core.subscribeEvents((event) => {
      if (event.type !== 'power_levels_changed') return;
      if (!this.#views.has(this.#key(event.room_id))) return;
      this.load(event.room_id).catch((error: unknown) => {
        console.debug('[sable room] permissions unavailable', error);
      });
    });
  }

  #key(roomId: string): string {
    return `${this.core.session?.account_id ?? ''}\n${roomId}`;
  }

  get(roomId: string): RoomPermissionsView | null {
    return this.#views.get(this.#key(roomId)) ?? null;
  }

  set(roomId: string, view: RoomPermissionsView): void {
    const key = this.#key(roomId);
    this.#requests.set(key, (this.#requests.get(key) ?? 0) + 1);
    this.#views.set(key, view);
  }

  async load(roomId: string): Promise<RoomPermissionsView> {
    const key = this.#key(roomId);
    const request = (this.#requests.get(key) ?? 0) + 1;
    this.#requests.set(key, request);
    const view = await this.core.rpc.members.permissions({ room_id: roomId });
    if (this.#requests.get(key) === request) this.#views.set(key, view);
    return view;
  }
}

const stores = new WeakMap<PermissionsCore, RoomPermissions>();

export function roomPermissionsFor(core: PermissionsCore): RoomPermissions {
  let store = stores.get(core);
  if (!store) {
    store = new RoomPermissions(core);
    stores.set(core, store);
  }
  return store;
}
