import { getContext, setContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type {
  SubscriptionId,
  ThreadMentionView,
  ThreadRefView,
  ThreadSidebarChange,
  TimelineItemView,
} from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import { replyPreviewBody } from '#lib/features/room/messages/reply-preview.js';
import { i18n } from '#lib/i18n.js';
import { firstRoomSettled, isFirstRoomSettled } from '#lib/rooms/first-room-gate.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import type { ThreadUnread } from '#lib/rooms/thread-roots.svelte.js';

export const THREAD_ACTIVITY_WINDOW = 7 * 24 * 60 * 60 * 1000;

const context = Symbol('thread sidebar');

type ThreadEntry = { id: string; title: string; timestamp: number };
type CoreThread = {
  timestamp: number;
  active: boolean;
  mention: ThreadMentionView | null;
  title: string;
  rootActivity: number;
};
type Requested = { includeActive: boolean; revision: string; stale: boolean };
export type SidebarThread = ThreadEntry & { pinned: boolean; unread: boolean };

const titles = new WeakMap<TimelineItemView, string>();

function threadTitle(item: TimelineItemView): string {
  let title = titles.get(item);
  if (title === undefined) {
    title = (item.forum_title ?? replyPreviewBody(item.content)).replace(/\s+/g, ' ').trim();
    titles.set(item, title);
  }
  return title;
}

function threadActivity(root: TimelineItemView): number {
  return root.thread_summary?.latest_timestamp ?? root.timestamp;
}

function threadEntry(item: TimelineItemView): ThreadEntry | null {
  if (!item.event_id) return null;
  return { id: item.event_id, title: threadTitle(item), timestamp: threadActivity(item) };
}

function hasThreadRef(list: readonly ThreadRefView[], roomId: string, rootId: string): boolean {
  return list.some((entry) => entry.room_id === roomId && entry.event_id === rootId);
}

export class ThreadSidebar {
  private pins = $state.raw<readonly ThreadRefView[]>([]);
  private dismissed = $state.raw<readonly ThreadRefView[]>([]);
  private readonly threads = new SvelteMap<string, ReadonlyMap<string, CoreThread>>();
  private readonly replied = new SvelteMap<string, ReadonlyMap<string, ThreadEntry>>();
  private readonly details = new SvelteMap<string, ReadonlyMap<string, ThreadEntry>>();
  private readonly unread = new SvelteMap<string, ReadonlyMap<string, ThreadUnread>>();
  private readonly publishedAt = new SvelteMap<string, number>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping not read in templates
  private readonly requested = new Map<string, Requested>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- batch of rooms not read in templates
  private readonly batch = new Map<string, boolean>();
  private subscription: SubscriptionId | null = null;
  private stopView: (() => void) | undefined;
  private generation = 0;
  private flushing = false;
  private scheduled = false;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private now = $state(0);
  ready = $state(false);

  constructor(private readonly core: CoreClient) {}

  start(): void {
    this.stop();
    const generation = this.generation;
    this.now = Date.now();
    this.stopView = openView(this.core, {
      open: () => this.core.rpc.timeline.subscribeThreadSidebar({}),
      select: (event) =>
        event.type === 'thread_sidebar_view_diff'
          ? { subscription: event.subscription, diffs: event.changes }
          : null,
      opened: (opened, held) => {
        if (generation !== this.generation) return;
        this.subscription = opened.subscription;
        this.pins = opened.sidebar.pins;
        this.dismissed = opened.sidebar.dismissed;
        this.ready = true;
        this.apply(held);
        this.flush();
      },
      update: (changes) => {
        this.apply(changes);
      },
      failed: (error) => {
        console.debug('[sable threads] sidebar unavailable', error);
      },
    });
  }

  stop(): void {
    this.generation += 1;
    this.stopView?.();
    this.stopView = undefined;
    this.subscription = null;
    clearTimeout(this.expiryTimer);
    this.ready = false;
    this.pins = [];
    this.dismissed = [];
    this.threads.clear();
    this.replied.clear();
    this.details.clear();
    this.unread.clear();
    this.publishedAt.clear();
    this.requested.clear();
    this.batch.clear();
    this.flushing = false;
    this.scheduled = false;
  }

  hasPin(roomId: string, rootId: string): boolean {
    return hasThreadRef(this.pins, roomId, rootId);
  }

  isDismissed(roomId: string, rootId: string): boolean {
    return hasThreadRef(this.dismissed, roomId, rootId);
  }

  isAutoListed(roomId: string, rootId: string): boolean {
    if (!preferences.showActiveThreadsInSidebar) return false;
    if (this.hasPin(roomId, rootId) || this.isDismissed(roomId, rootId)) return false;
    const entry = this.activeEntry(roomId, rootId);
    return entry !== undefined && entry.timestamp > this.now - THREAD_ACTIVITY_WINDOW;
  }

  async togglePin(roomId: string, rootId: string, root?: TimelineItemView | null): Promise<void> {
    if (!this.ready) return;
    if (root) this.remember(roomId, [root]);
    await this.core.rpc.account.setThreadPin({
      room_id: roomId,
      event_id: rootId,
      pinned: !this.hasPin(roomId, rootId),
    });
  }

  async setDismissed(roomId: string, rootId: string, dismissed: boolean): Promise<void> {
    if (!this.ready) return;
    await this.core.rpc.account.setThreadDismissed({
      room_id: roomId,
      event_id: rootId,
      dismissed,
    });
  }

  remember(roomId: string, roots: readonly TimelineItemView[]): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- snapshot map stored inside SvelteMap
    const entries = new Map(this.details.get(roomId));
    for (const root of roots) {
      const entry = threadEntry(root);
      if (entry) {
        const previous = entries.get(entry.id);
        entries.set(
          entry.id,
          previous && previous.timestamp > entry.timestamp
            ? { ...entry, timestamp: previous.timestamp }
            : entry
        );
      }
    }
    this.details.set(roomId, entries);
  }

  publishUnread(roomId: string, unread: ReadonlyMap<string, ThreadUnread>): void {
    this.unread.set(roomId, unread);
    this.publishedAt.set(roomId, Date.now());
  }

  unreadState(roomId: string, rootId: string): ThreadUnread | undefined {
    return this.unread.get(roomId)?.get(rootId);
  }

  noteReply(roomId: string, rootId: string, root: TimelineItemView | null | undefined): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- snapshot map stored inside SvelteMap
    const entries = new Map(this.replied.get(roomId));
    entries.set(rootId, {
      id: rootId,
      title: (root && threadEntry(root)?.title) || '',
      timestamp: Date.now(),
    });
    this.replied.set(roomId, entries);
    this.scheduleExpiry();
    if (preferences.showActiveThreadsInSidebar && this.isDismissed(roomId, rootId)) {
      this.setDismissed(roomId, rootId, false).catch((error: unknown) => {
        console.debug('[sable threads] restoring dismissed thread failed', error);
      });
    }
  }

  /** What the account took part in or was mentioned in, before the activity window applies. */
  private activeEntry(roomId: string, rootId: string): ThreadEntry | undefined {
    const core = this.threads.get(roomId)?.get(rootId);
    const replied = this.replied.get(roomId)?.get(rootId);
    const coreEntry = core?.active ? core : undefined;
    if (!coreEntry && !replied) return undefined;
    const detail = this.details.get(roomId)?.get(rootId);
    return {
      id: rootId,
      title: detail?.title || core?.title || replied?.title || '',
      timestamp: Math.max(
        coreEntry?.timestamp ?? 0,
        replied?.timestamp ?? 0,
        core?.rootActivity ?? 0,
        detail?.timestamp ?? 0
      ),
    };
  }

  /** The open room's read state covers mentions sent before it was last published. */
  private isUnread(roomId: string, rootId: string): boolean {
    if (this.unread.get(roomId)?.has(rootId)) return true;
    const mention = this.threads.get(roomId)?.get(rootId)?.mention;
    return (
      mention != null && mention.unread && mention.timestamp > (this.publishedAt.get(roomId) ?? 0)
    );
  }

  rows(roomId: string): SidebarThread[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulation before returning sorted array
    const rows = new Map<string, SidebarThread>();
    if (preferences.showActiveThreadsInSidebar) {
      const cutoff = this.now - THREAD_ACTIVITY_WINDOW;
      const ids = [
        ...(this.threads.get(roomId)?.keys() ?? []),
        ...(this.replied.get(roomId)?.keys() ?? []),
      ];
      for (const id of ids) {
        if (rows.has(id) || this.isDismissed(roomId, id)) continue;
        const entry = this.activeEntry(roomId, id);
        if (!entry || entry.timestamp <= cutoff) continue;
        rows.set(id, { ...entry, pinned: false, unread: this.isUnread(roomId, id) });
      }
    }
    for (const pin of this.pins) {
      if (pin.room_id !== roomId) continue;
      const core = this.threads.get(roomId)?.get(pin.event_id);
      const detail = this.details.get(roomId)?.get(pin.event_id);
      const entry = rows.get(pin.event_id) ?? {
        id: pin.event_id,
        title: detail?.title || core?.title || '',
        timestamp: Math.max(detail?.timestamp ?? 0, core?.rootActivity ?? 0),
      };
      rows.set(entry.id, { ...entry, pinned: true, unread: this.isUnread(roomId, entry.id) });
    }
    return [...rows.values()].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.timestamp - a.timestamp
    );
  }

  /** Asks the core to look for the room's threads, which it does once unless the room went stale. */
  discover(
    roomId: string,
    revision: string,
    includeActive = preferences.showActiveThreadsInSidebar
  ): void {
    if (this.stopView === undefined) return;
    const previous = this.requested.get(roomId);
    if (
      previous?.includeActive === includeActive &&
      !(previous.stale && previous.revision !== revision)
    ) {
      if (!previous.stale) previous.revision = revision;
      return;
    }
    this.requested.set(roomId, { includeActive, revision, stale: false });
    this.batch.set(roomId, includeActive);
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.flush();
    });
  }

  private flush(): void {
    if (this.subscription === null || this.batch.size === 0) return;
    if (!isFirstRoomSettled()) {
      if (this.flushing) return;
      this.flushing = true;
      const generation = this.generation;
      void firstRoomSettled.then(() => {
        if (generation !== this.generation) return;
        this.flushing = false;
        this.flush();
      });
      return;
    }
    const subscription = this.subscription;
    for (const includeActive of [true, false]) {
      const roomIds = [...this.batch].filter(([, include]) => include === includeActive);
      if (roomIds.length === 0) continue;
      for (const [roomId] of roomIds) this.batch.delete(roomId);
      this.core.rpc.timeline
        .discoverThreads({
          subscription,
          room_ids: roomIds.map(([roomId]) => roomId),
          include_active: includeActive,
        })
        .catch((error: unknown) => {
          console.debug('[sable threads] discovery not requested', error);
          for (const [roomId] of roomIds) this.requested.delete(roomId);
        });
    }
  }

  private apply(changes: readonly ThreadSidebarChange[]): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulation before storing
    const touched = new Map<string, Map<string, CoreThread>>();
    const room = (roomId: string) => {
      let threads = touched.get(roomId);
      if (!threads) {
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- snapshot map stored inside SvelteMap
        threads = new Map(this.threads.get(roomId));
        touched.set(roomId, threads);
      }
      return threads;
    };
    for (const change of changes) {
      if (change.op === 'document') {
        this.pins = change.pins;
        this.dismissed = change.dismissed;
      } else if (change.op === 'thread') {
        const threads = room(change.room_id);
        const previous = threads.get(change.root_id);
        threads.set(change.root_id, {
          timestamp: change.timestamp,
          active: change.active,
          mention: change.mention,
          title: change.root ? threadTitle(change.root) : (previous?.title ?? ''),
          rootActivity: change.root ? threadActivity(change.root) : (previous?.rootActivity ?? 0),
        });
      } else if (change.op === 'removed') {
        room(change.room_id).delete(change.root_id);
      } else {
        for (const [roomId, requested] of this.requested) {
          if (change.room_ids === null || change.room_ids.includes(roomId)) requested.stale = true;
        }
      }
    }
    for (const [roomId, threads] of touched) this.threads.set(roomId, threads);
    if (touched.size > 0) this.scheduleExpiry();
  }

  private scheduleExpiry(): void {
    clearTimeout(this.expiryTimer);
    this.now = Date.now();
    let next = Infinity;
    for (const source of [this.threads, this.replied]) {
      for (const [roomId, entries] of source) {
        for (const id of entries.keys()) {
          const entry = this.activeEntry(roomId, id);
          if (!entry) continue;
          const expires = entry.timestamp + THREAD_ACTIVITY_WINDOW;
          if (expires > this.now) next = Math.min(next, expires);
        }
      }
    }
    if (Number.isFinite(next)) {
      this.expiryTimer = setTimeout(
        () => {
          this.scheduleExpiry();
        },
        Math.min(next - this.now, 0x7fffffff)
      );
    }
  }
}

export function saveThreadSidebarAction(
  work: Promise<void> | undefined,
  failKey: 'timeline.threadPinFailed' | 'timeline.threadDismissFailed',
  context: string
): void {
  void work?.catch((error: unknown) => {
    console.warn(`[sable threads] ${context} could not be saved`, error);
    toasts.error(i18n.t(failKey));
  });
}

export function provideThreadSidebar(sidebar: ThreadSidebar): void {
  setContext(context, sidebar);
}

export function useThreadSidebar(): ThreadSidebar | undefined {
  return getContext<ThreadSidebar | undefined>(context);
}
