import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import type {
  CoreEvent,
  InboxFilter,
  InboxItemView,
  InboxStatusView,
} from '#src/generated/protocol';
import { applyDiffs } from '#src/transport';

export type InboxFeedCore = Pick<CoreClient, 'rpc' | 'subscribeEvents'>;

type InboxChange = Extract<CoreEvent, { type: 'inbox_view_diff' }>;

export class InboxFeed {
  items = $state.raw<InboxItemView[]>([]);
  loadingHistory = $state(false);
  historyChecked = $state(false);
  olderHistory = $state(true);
  /** Settles once the last query opened has its entries. */
  opening: Promise<void> = Promise.resolve();
  #status = $state.raw<InboxStatusView | null>(null);
  #openFailed = $state(false);
  #historyFailed = $state(false);
  loaded = $derived(this.#status !== null || this.#openFailed);
  hasMore = $derived(this.#status?.has_more ?? false);
  checking = $derived(this.loadingHistory || (this.#status?.checking ?? false));
  /** Stays set while a later query of the same feed checks again. */
  checked = $state(false);
  failed = $derived(this.#openFailed || this.#historyFailed || (this.#status?.failed ?? false));
  #close: (() => void) | undefined;
  #history: Promise<void> | null = null;

  /** A feed for `roomId` counts `limit` in events instead of rooms. */
  constructor(
    private readonly core: InboxFeedCore,
    private readonly roomId: string | null = null
  ) {}

  open(filter: InboxFilter, includeRead: boolean, limit: number, query = ''): void {
    this.#close?.();
    if (!includeRead) this.#historyFailed = false;
    this.opening = new Promise((resolve) => {
      this.#close = openView(this.core, {
        open: () =>
          this.core.rpc.notifications.subscribeInbox({
            filter,
            include_read: includeRead,
            limit,
            room_id: this.roomId,
            query: query === '' ? null : query,
          }),
        select: (event) =>
          event.type === 'inbox_view_diff'
            ? { subscription: event.subscription, diffs: [event] }
            : null,
        opened: (opened, held) => {
          this.items = opened.items;
          this.#openFailed = false;
          this.#setStatus(opened.status);
          for (const change of held) this.#apply(change);
          resolve();
        },
        update: (changes) => {
          for (const change of changes) this.#apply(change);
        },
        failed: (error) => {
          console.warn('[sable inbox] loading notifications failed', error);
          this.#openFailed = true;
          resolve();
        },
      });
    });
  }

  loadHistory(): Promise<void> {
    this.#history ??= this.#loadHistory().finally(() => {
      this.#history = null;
    });
    return this.#history;
  }

  dispose(): void {
    this.#close?.();
    this.#close = undefined;
  }

  async #loadHistory(): Promise<void> {
    this.loadingHistory = true;
    try {
      const page = await this.core.rpc.notifications.backfillInbox({
        include_read: true,
        room_id: this.roomId,
      });
      this.olderHistory = page.has_more;
      this.#historyFailed = false;
    } catch (error) {
      console.warn('[sable inbox] loading older notifications failed', error);
      this.#historyFailed = true;
    } finally {
      this.loadingHistory = false;
      this.historyChecked = true;
    }
  }

  #apply(change: InboxChange): void {
    if (change.diffs.length > 0) this.items = applyDiffs(this.items, change.diffs);
    this.#setStatus(change.status);
  }

  #setStatus(status: InboxStatusView): void {
    this.#status = status;
    if (status.checked) this.checked = true;
  }
}
