import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import type {
  SubscriptionId,
  ThreadPreviewsView,
  ThreadsChange,
  ThreadsStatusView,
  ThreadUnreadView,
  TimelineItemView,
} from '#src/generated/protocol';
import { applyDiffs } from '#src/transport';

export type ThreadUnread = Pick<ThreadUnreadView, 'fresh' | 'replies'>;

const NONE = new Map<string, never>();
const IDLE: ThreadsStatusView = { loading: false, failed: false, has_more: false };

function index<Item, Key, Value>(
  list: readonly Item[],
  entry: (item: Item) => readonly [Key, Value]
): ReadonlyMap<Key, Value> {
  return new Map(list.map(entry));
}

export class ThreadRoots {
  items = $state.raw<TimelineItemView[]>([]);
  latest = $state.raw<TimelineItemView[]>([]);
  readonly latestById = $derived(index(this.latest, (reply) => [reply.event_id, reply]));
  activity = $state.raw<ReadonlyMap<string, ThreadUnread>>(NONE);
  /** What the receipts alone say, for the threads that have one. */
  receipts = $state.raw<ReadonlyMap<string, boolean>>(NONE);
  activeRoomId = $state<string | null>(null);
  #status = $state.raw(IDLE);
  readonly loading = $derived(this.#status.loading);
  readonly error = $derived(this.#status.failed);
  readonly hasMore = $derived(this.#status.has_more);
  #previews: ThreadPreviewsView;
  #subscription: Promise<SubscriptionId | null> = Promise.resolve(null);
  #close: (() => void) | undefined;

  constructor(
    private readonly core: CoreClient,
    options: { lazyPreviews?: boolean } = {}
  ) {
    this.#previews = options.lazyPreviews ? 'none' : 'all';
  }

  async start(roomId: string): Promise<void> {
    this.stop();
    this.activeRoomId = roomId;
    this.items = [];
    this.latest = [];
    this.activity = NONE;
    this.receipts = NONE;
    this.#status = { ...IDLE, loading: true };
    this.#close = openView(this.core, {
      open: () => {
        const opening = this.core.rpc.timeline.subscribeThreads({
          room_id: roomId,
          previews: this.#previews,
        });
        this.#subscription = opening.then(
          ({ subscription }) => subscription,
          () => null
        );
        return opening;
      },
      select: (event) =>
        event.type === 'threads_view_diff'
          ? { subscription: event.subscription, diffs: [event.change] }
          : null,
      opened: (opened, held) => {
        this.items = opened.roots;
        this.#status = opened.status;
        this.#apply(held);
      },
      update: (changes) => {
        this.#apply(changes);
      },
      failed: (error) => {
        console.warn('[sable threads] loading threads failed', error);
        this.#status = { ...IDLE, failed: true };
      },
    });
    await this.#subscription;
  }

  stop(): void {
    this.#close?.();
    this.#close = undefined;
    this.#subscription = Promise.resolve(null);
    this.#status = IDLE;
    this.activeRoomId = null;
  }

  async retry(): Promise<void> {
    if ((await this.#subscription) !== null) await this.#load(false);
    else if (this.activeRoomId !== null) await this.start(this.activeRoomId);
  }

  async loadMore(): Promise<void> {
    if (this.hasMore) await this.#load(true);
  }

  markRootRead(rootId: string): void {
    this.#command((subscription) =>
      this.core.rpc.timeline.markThreadRead({ subscription, root_event_id: rootId })
    );
  }

  markRead(rootId: string, item: TimelineItemView): void {
    const { event_id, timestamp } = item;
    if (!event_id) return;
    this.#command((subscription) =>
      this.core.rpc.timeline.markThreadRead({
        subscription,
        root_event_id: rootId,
        reply: { event_id, timestamp },
      })
    );
  }

  setPreviewing(enabled: boolean): void {
    const previews = enabled ? 'missing' : 'none';
    if (previews === this.#previews) return;
    this.#previews = previews;
    this.#command((subscription) =>
      this.core.rpc.timeline.setThreadPreviews({ subscription, previews })
    );
  }

  #command(send: (subscription: SubscriptionId) => Promise<unknown>): void {
    this.#subscription
      .then((subscription) => (subscription === null ? null : send(subscription)))
      .catch((error: unknown) => {
        console.debug('[sable threads] command failed', error);
      });
  }

  async #load(more: boolean): Promise<void> {
    const opened = this.#subscription;
    const subscription = await opened;
    if (subscription === null) return;
    let failed = false;
    try {
      await this.core.rpc.timeline.loadThreads({ subscription, more });
    } catch (error) {
      console.warn('[sable threads] loading threads failed', error);
      failed = true;
    }
    // The answer can overtake the status event, and callers read `error` right after it.
    if (opened === this.#subscription) this.#status = { ...this.#status, failed };
  }

  #apply(changes: readonly ThreadsChange[]): void {
    for (const change of changes) {
      if (change.roots.length > 0) this.items = applyDiffs(this.items, change.roots);
      if (change.latest.length > 0) this.latest = applyDiffs(this.latest, change.latest);
      if (change.unread) {
        this.activity = index(change.unread, (thread) => [thread.root_id, thread]);
      }
      if (change.receipts) {
        this.receipts = index(change.receipts, ({ root_id, unread }) => [root_id, unread]);
      }
      this.#status = change.status;
    }
  }
}
