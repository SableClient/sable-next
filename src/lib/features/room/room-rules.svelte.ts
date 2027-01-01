import { createContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openLatest } from '#lib/core/view-subscription.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import type { Rpc, RoomRulesView } from '#src/generated/protocol';

export const ROOM_RULES_EVENT_TYPE = 'computer.gingershaped.msc4534.rules';

type RulesRpc = { room_state: Pick<Rpc['room_state'], 'acceptRules'> };

/** Dismissed prompts by the room the rules come from, kept until the app restarts. */
const dismissed = new SvelteMap<string, number>();

function sameRules(left: RoomRulesView, right: RoomRulesView): boolean {
  return (
    left.source_room_id === right.source_room_id &&
    left.version === right.version &&
    left.html === right.html
  );
}

export function openRules(
  core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>,
  roomId: string,
  apply: (rules: RoomRulesView | null, failed: boolean) => void
): () => void {
  return openLatest(core, {
    open: () => core.rpc.room_state.subscribeRules({ room_id: roomId }),
    select: (event) => (event.type === 'room_rules_view' ? event : null),
    show: ({ rules, failed }) => {
      apply(rules, failed);
    },
    failed: (error) => {
      console.debug('[sable room] rules unavailable', error);
      apply(null, true);
    },
  });
}

export class RoomRules {
  view = $state.raw<RoomRulesView | null>(null);
  /**
   * The rules on screen. They stay as read while the dialog is up, so that
   * accepting never covers text that arrived under the reader.
   */
  shown = $state.raw<RoomRulesView | null>(null);
  open = $state(false);
  accepting = $state(false);

  constructor(private readonly rpc: RulesRpc) {}

  get blocking(): boolean {
    return this.view !== null && this.view.require_acceptance && !this.view.accepted;
  }

  get prompting(): boolean {
    const view = this.view;
    return this.blocking && view !== null && dismissed.get(view.source_room_id) !== view.version;
  }

  get visible(): boolean {
    return this.shown !== null && (this.open || this.prompting);
  }

  get stale(): boolean {
    return this.shown !== null && this.view !== null && this.shown !== this.view;
  }

  get removed(): boolean {
    return this.shown !== null && this.view === null;
  }

  sourceName(roomId: string, roomList: Pick<RoomList, 'labelFor'>): string | null {
    const source = this.shown?.source_room_id;
    return source && source !== roomId ? roomList.labelFor(source) : null;
  }

  review(): void {
    this.shown = this.view;
  }

  dismiss(): void {
    this.open = false;
    if (this.view) dismissed.set(this.view.source_room_id, this.view.version);
    this.shown = this.view;
  }

  follow(core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>, roomId: () => string): void {
    $effect(() => {
      const target = roomId();
      this.view = null;
      this.shown = null;
      this.open = false;
      this.accepting = false;
      if (!target) return;
      return openRules(core, target, (rules) => {
        this.#apply(rules);
      });
    });
  }

  async accept(): Promise<void> {
    const view = this.shown;
    if (view === null || this.stale || this.removed || this.accepting) return;
    this.accepting = true;
    try {
      await this.rpc.room_state.acceptRules({
        room_id: view.source_room_id,
        version: view.version,
      });
      this.open = false;
    } catch (error) {
      this.accepting = false;
      throw error;
    }
  }

  #apply(view: RoomRulesView | null): void {
    const keep =
      this.visible && this.shown !== null && (view === null || !sameRules(this.shown, view));
    // A prompt would close with the rules it was asking about, without a word.
    if (keep && view === null) this.open = true;
    this.view = view;
    if (!keep) this.shown = view;
    if (keep || view === null || view.accepted) this.accepting = false;
  }
}

export const [useRoomRulesOpener, provideRoomRulesOpener, hasRoomRulesOpener] =
  createContext<() => void>();

export function followRoomRules(
  core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>,
  roomId: () => string
): RoomRules {
  const rules = new RoomRules(core.rpc);
  rules.follow(core, roomId);
  provideRoomRulesOpener(() => {
    if (rules.view) rules.open = true;
  });
  return rules;
}
