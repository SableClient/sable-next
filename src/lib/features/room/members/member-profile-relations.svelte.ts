import type { MutualRoomView } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';

export type RelationsStatus = 'loading' | 'ready' | 'failed';

export class MemberProfileRelations {
  rooms = $state.raw<MutualRoomView[]>([]);
  ignored = $state(false);
  status = $state<RelationsStatus>('loading');

  #userId: string | null = null;
  #self = false;
  #generation = 0;

  constructor(private readonly core: CoreClient) {}

  sync(userId: string, self: boolean): void {
    if (this.#userId === userId && this.#self === self) return;
    this.#userId = userId;
    this.#self = self;
    const generation = ++this.#generation;
    this.rooms = [];
    this.ignored = false;
    this.status = 'loading';
    if (self) return;
    void this.core.userRelations(userId).then(
      (relations) => {
        if (generation !== this.#generation) return;
        this.rooms = relations.mutual_rooms;
        this.ignored = relations.ignored;
        this.status = 'ready';
      },
      (error: unknown) => {
        if (generation !== this.#generation) return;
        console.warn('[sable profile] user relations unavailable', error);
        this.status = 'failed';
      }
    );
  }

  retry(): void {
    const userId = this.#userId;
    if (userId === null) return;
    this.#userId = null;
    this.sync(userId, this.#self);
  }

  dispose(): void {
    this.#generation += 1;
    this.#userId = null;
    this.#self = false;
  }
}
