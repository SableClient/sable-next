import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import type { TimelineItemView } from '#src/generated/protocol';

const MAX_EMPTY_PAGES = 10;

export class TimelineFuture {
  pending = $state(false);
  failed = $state(false);
  #task: Promise<void> | null = null;
  #requestedItems: readonly TimelineItemView[] | null = null;

  constructor(
    private readonly timeline: () => RoomTimeline,
    private readonly load: () => Promise<boolean>
  ) {}

  canRefill(): boolean {
    return !this.failed && this.timeline().items !== this.#requestedItems;
  }

  request(manual = false): Promise<void> {
    if (this.#task) return this.#task;
    if (manual) {
      this.failed = false;
      this.#requestedItems = null;
    }
    if (!this.canRefill()) return Promise.resolve();
    this.#requestedItems = this.timeline().items;
    this.pending = true;
    const task: Promise<void> = Promise.resolve()
      .then(() => this.#loadUntilNewItems(task))
      .catch((error: unknown) => {
        if (this.#task === task) this.failed = true;
        throw error;
      })
      .finally(() => {
        if (this.#task !== task) return;
        this.#task = null;
        this.pending = false;
      });
    this.#task = task;
    return task;
  }

  async #loadUntilNewItems(task: Promise<void>): Promise<void> {
    for (let page = 0; page < MAX_EMPTY_PAGES && this.#task === task; page++) {
      const before = this.timeline().items;
      const reachedEnd = await this.load();
      if (reachedEnd || this.timeline().error !== null || this.timeline().items !== before) return;
    }
  }

  reset(): void {
    this.#task = null;
    this.#requestedItems = null;
    this.pending = false;
    this.failed = false;
  }
}
