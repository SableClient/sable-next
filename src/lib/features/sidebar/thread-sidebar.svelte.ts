import { getContext, setContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { ThreadRefView, ThreadSidebarView, TimelineItemView } from '#src/generated/protocol';
import { AccountDataSync } from '#lib/core/account-data-sync.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { replyPreviewBody } from '#lib/features/room/messages/reply-preview.js';
import { i18n } from '#lib/i18n.js';
import { firstRoomSettled, isFirstRoomSettled } from '#lib/rooms/first-room-gate.js';
import { loadThreadReplies, threadReplyRevision } from '#lib/rooms/thread-replies.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import {
  threadActivity,
  THREAD_ACTIVITY_WINDOW,
  type ThreadUnread,
} from '#lib/rooms/thread-roots.svelte.js';

const SIDEBAR_EVENT = 'moe.sable.next.thread_sidebar';
const MAX_REQUESTS = 3;
const GAP_RECHECK_MS = 5 * 60_000;
const MAX_GAP_RECHECK_MS = 60 * 60_000;
const MAX_DISCOVERY_PAGES = 5;
const MENTION_LIMIT = 200;
const context = Symbol('thread sidebar');

type ThreadEntry = { id: string; title: string; timestamp: number };
type MentionEntry = ThreadEntry & { unread: boolean };
type RoomCheck = {
  includeActive: boolean;
  revision: string;
  stale: boolean;
  loadedAt: number;
  gapWait: number;
  gapTimer: ReturnType<typeof setTimeout> | undefined;
  gapCheck: boolean;
  checked: Set<string>;
  checkedOwn: Set<string>;
};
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

function threadEntry(item: TimelineItemView): ThreadEntry | null {
  if (!item.event_id) return null;
  return { id: item.event_id, title: threadTitle(item), timestamp: threadActivity(item) };
}

function hasThreadRef(list: readonly ThreadRefView[], roomId: string, rootId: string): boolean {
  return list.some((entry) => entry.room_id === roomId && entry.event_id === rootId);
}

function withoutThreadRef(
  list: readonly ThreadRefView[],
  roomId: string,
  rootId: string
): ThreadRefView[] {
  return list.filter((entry) => entry.room_id !== roomId || entry.event_id !== rootId);
}

export class ThreadSidebar {
  private pins = $state.raw<ThreadRefView[]>([]);
  private dismissed = $state.raw<ThreadRefView[]>([]);
  private readonly participated = new SvelteMap<string, ThreadEntry[]>();
  private readonly mentioned = new SvelteMap<string, MentionEntry[]>();
  private readonly details = new SvelteMap<string, Map<string, ThreadEntry>>();
  private readonly unread = new SvelteMap<string, ReadonlyMap<string, ThreadUnread>>();
  private readonly publishedAt = new SvelteMap<string, number>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping not read in templates
  private readonly requested = new Map<string, RoomCheck>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request queue not read in templates
  private readonly queue = new Set<string>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- in-flight tracking not read in templates
  private readonly loading = new Set<string>();
  private readonly sync = new AccountDataSync([SIDEBAR_EVENT], (generation) =>
    this.pullSidebar(generation)
  );
  private generation = 0;
  private mutationRevision = 0;
  private confirmed: ThreadSidebarView = { pins: [], dismissed: [] };
  private pendingMutations = 0;
  private writeChain: Promise<void> = Promise.resolve();
  private running = 0;
  private mentionsLoading = false;
  private mentionsPending = false;
  private stopEvents: (() => void) | undefined;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private now = $state(0);
  ready = $state(false);

  constructor(private readonly core: CoreClient) {}

  start(): void {
    this.stop();
    this.now = Date.now();
    this.stopEvents = this.core.subscribeEvents((event) => {
      if (event.type === 'thread_reply') {
        this.noteSyncedReply(event.room_id, event.root_id, event.sender, event.timestamp);
      } else if (event.type === 'timeline_gap') {
        if (event.room_id === null) this.markStale();
        else this.noteGap(event.room_id);
      } else if (event.type === 'inbox_changed') {
        void this.loadMentions();
      } else if (
        event.type === 'sync_status' &&
        (event.state === 'offline' || event.state === 'error')
      ) {
        this.markStale();
      }
    });
    this.sync.start(this.core);
    void this.loadMentions();
  }

  stop(): void {
    this.generation += 1;
    this.sync.stop();
    this.stopEvents?.();
    this.stopEvents = undefined;
    clearTimeout(this.expiryTimer);
    this.ready = false;
    this.confirmed = { pins: [], dismissed: [] };
    this.pendingMutations = 0;
    this.writeChain = Promise.resolve();
    this.pins = [];
    this.dismissed = [];
    this.participated.clear();
    this.mentioned.clear();
    this.mentionsLoading = false;
    this.mentionsPending = false;
    this.details.clear();
    this.unread.clear();
    this.publishedAt.clear();
    this.queue.clear();
    this.loading.clear();
    this.running = 0;
    for (const room of this.requested.values()) clearTimeout(room.gapTimer);
    this.requested.clear();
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
    const entry =
      this.participated.get(roomId)?.find((candidate) => candidate.id === rootId) ??
      this.mentioned.get(roomId)?.find((candidate) => candidate.id === rootId);
    return (
      entry !== undefined && this.activityTime(roomId, entry) > this.now - THREAD_ACTIVITY_WINDOW
    );
  }

  private async applyMutation(
    key: 'pins' | 'dismissed',
    roomId: string,
    rootId: string,
    enabled: boolean,
    mutate: () => Promise<ThreadSidebarView>,
    root?: TimelineItemView | null
  ): Promise<void> {
    if (!this.ready) return;
    const generation = this.generation;
    this.mutationRevision += 1;
    this.pendingMutations += 1;
    if (root) this.remember(roomId, [root]);
    const ref = { room_id: roomId, event_id: rootId };
    const pins =
      key === 'pins' || enabled ? withoutThreadRef(this.pins, roomId, rootId) : this.pins;
    const dismissed =
      key === 'dismissed' || enabled
        ? withoutThreadRef(this.dismissed, roomId, rootId)
        : this.dismissed;
    this.pins = key === 'pins' && enabled ? [...pins, ref] : pins;
    this.dismissed = key === 'dismissed' && enabled ? [...dismissed, ref] : dismissed;
    const run = this.writeChain.then(async () => {
      const result = await mutate();
      if (this.generation !== generation) return;
      this.confirmed = result;
    });
    this.writeChain = run.catch(() => {});
    try {
      await run;
    } finally {
      if (this.generation === generation) {
        this.pendingMutations -= 1;
        if (this.pendingMutations === 0) {
          this.pins = this.confirmed.pins;
          this.dismissed = this.confirmed.dismissed;
        }
      }
    }
  }

  async togglePin(roomId: string, rootId: string, root?: TimelineItemView | null): Promise<void> {
    const pinned = !this.hasPin(roomId, rootId);
    await this.applyMutation(
      'pins',
      roomId,
      rootId,
      pinned,
      () =>
        this.core.rpc.account.setThreadPin({
          room_id: roomId,
          event_id: rootId,
          pinned,
        }),
      root
    );
  }

  async setDismissed(roomId: string, rootId: string, dismissed: boolean): Promise<void> {
    await this.applyMutation('dismissed', roomId, rootId, dismissed, () =>
      this.core.rpc.account.setThreadDismissed({
        room_id: roomId,
        event_id: rootId,
        dismissed,
      })
    );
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
    const entries = this.participated.get(roomId) ?? [];
    const timestamp = Date.now();
    const title = (root && threadEntry(root)?.title) || '';
    this.participated.set(roomId, [
      ...entries.filter((entry) => entry.id !== rootId),
      { id: rootId, title, timestamp },
    ]);
    this.scheduleExpiry();
    if (preferences.showActiveThreadsInSidebar && this.isDismissed(roomId, rootId)) {
      void this.setDismissed(roomId, rootId, false).catch((error: unknown) => {
        console.debug('[sable threads] restoring dismissed thread failed', error);
      });
    }
  }

  private activityTime(roomId: string, entry: ThreadEntry): number {
    return Math.max(entry.timestamp, this.details.get(roomId)?.get(entry.id)?.timestamp ?? 0);
  }

  /** The open room's read state covers mentions sent before it was last published. */
  private isUnread(roomId: string, rootId: string): boolean {
    if (this.unread.get(roomId)?.has(rootId)) return true;
    const mention = this.mentioned.get(roomId)?.find((entry) => entry.id === rootId);
    return (
      mention !== undefined &&
      mention.unread &&
      mention.timestamp > (this.publishedAt.get(roomId) ?? 0)
    );
  }

  rows(roomId: string): SidebarThread[] {
    const details = this.details.get(roomId);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulation before returning sorted array
    const rows = new Map<string, SidebarThread>();
    if (preferences.showActiveThreadsInSidebar) {
      const cutoff = this.now - THREAD_ACTIVITY_WINDOW;
      for (const entry of [
        ...(this.participated.get(roomId) ?? []),
        ...(this.mentioned.get(roomId) ?? []),
      ]) {
        if (rows.has(entry.id) || this.isDismissed(roomId, entry.id)) continue;
        const detail = details?.get(entry.id);
        const timestamp = Math.max(entry.timestamp, detail?.timestamp ?? 0);
        if (timestamp <= cutoff) continue;
        rows.set(entry.id, {
          id: entry.id,
          title: detail?.title ?? entry.title,
          timestamp,
          pinned: false,
          unread: this.isUnread(roomId, entry.id),
        });
      }
    }
    for (const pin of this.pins) {
      if (pin.room_id !== roomId) continue;
      const entry = rows.get(pin.event_id) ??
        details?.get(pin.event_id) ?? {
          id: pin.event_id,
          title: '',
          timestamp: 0,
        };
      rows.set(entry.id, { ...entry, pinned: true, unread: this.isUnread(roomId, entry.id) });
    }
    return [...rows.values()].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.timestamp - a.timestamp
    );
  }

  discover(
    roomId: string,
    revision: string,
    includeActive = preferences.showActiveThreadsInSidebar
  ): void {
    if (this.stopEvents === undefined) return;
    const previous = this.requested.get(roomId);
    if (
      previous?.includeActive === includeActive &&
      !(previous.stale && previous.revision !== revision)
    ) {
      if (!previous.stale) previous.revision = revision;
      return;
    }
    if (previous) {
      Object.assign(previous, { includeActive, revision, stale: false });
    } else {
      this.requested.set(roomId, {
        includeActive,
        revision,
        stale: false,
        loadedAt: 0,
        gapWait: GAP_RECHECK_MS,
        gapTimer: undefined,
        gapCheck: false,
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping not read in templates
        checked: new Set(),
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping not read in templates
        checkedOwn: new Set(),
      });
    }
    this.queue.add(roomId);
    this.drain();
  }

  private noteSyncedReply(roomId: string, rootId: string, sender: string, timestamp: number): void {
    const room = this.requested.get(roomId);
    if (
      !preferences.showActiveThreadsInSidebar ||
      !room?.includeActive ||
      timestamp <= Date.now() - THREAD_ACTIVITY_WINDOW
    ) {
      return;
    }
    const own = sender === this.core.session?.user_id;
    const entries = this.participated.get(roomId) ?? [];
    const known = entries.find((entry) => entry.id === rootId);
    if (known || own) {
      this.participated.set(roomId, [
        ...entries.filter((entry) => entry.id !== rootId),
        {
          id: rootId,
          title: known?.title ?? '',
          timestamp: Math.max(timestamp, known?.timestamp ?? 0),
        },
      ]);
      this.scheduleExpiry();
    }
    const checked = own ? room.checkedOwn : room.checked;
    if (known || checked.has(rootId)) return;
    checked.add(rootId);
    if (own) {
      this.queue.add(roomId);
      this.drain();
    } else {
      this.noteGap(roomId);
    }
  }

  private noteGap(roomId: string): void {
    const room = this.requested.get(roomId);
    if (!preferences.showActiveThreadsInSidebar || !room?.includeActive || room.gapTimer) return;
    const recheck = () => {
      room.gapTimer = undefined;
      const wait = room.loadedAt + room.gapWait - Date.now();
      if (wait > 0) {
        room.gapTimer = setTimeout(recheck, wait);
        return;
      }
      room.gapCheck = true;
      this.queue.add(roomId);
      this.drain();
    };
    recheck();
  }

  private markStale(): void {
    for (const room of this.requested.values()) {
      room.stale = true;
      room.checked.clear();
      room.checkedOwn.clear();
    }
  }

  private drain(): void {
    if (!isFirstRoomSettled()) {
      const generation = this.generation;
      void firstRoomSettled.then(() => {
        if (generation === this.generation) this.drain();
      });
      return;
    }
    while (this.running < MAX_REQUESTS && this.queue.size > 0) {
      const roomId = [...this.queue].find((id) => !this.loading.has(id));
      if (roomId === undefined) return;
      this.queue.delete(roomId);
      this.loading.add(roomId);
      this.running += 1;
      const generation = this.generation;
      void this.loadRoom(roomId).finally(() => {
        if (generation !== this.generation) return;
        this.running -= 1;
        this.loading.delete(roomId);
        this.drain();
      });
    }
  }

  private async loadRoom(roomId: string): Promise<void> {
    const generation = this.generation;
    const room = this.requested.get(roomId);
    if (!room) return;
    const startedAt = Date.now();
    const cutoff = startedAt - THREAD_ACTIVITY_WINDOW;
    const gapCheck = room.gapCheck;
    room.gapCheck = false;
    try {
      if (!room.includeActive) return;
      room.loadedAt = startedAt;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulation for one async load
      const entries = new Map<string, ThreadEntry>();
      const candidates: { entry: ThreadEntry; revision: string }[] = [];
      const userId = this.core.session?.user_id;
      let from: string | null = null;
      let pages = 0;
      do {
        pages += 1;
        const page = await this.core.rpc.timeline.listThreads({
          room_id: roomId,
          from,
          participated: true,
        });
        if (generation !== this.generation) return;
        for (const root of page.roots) {
          const entry = threadEntry(root);
          if (!entry || entry.timestamp <= cutoff) continue;
          const summary = root.thread_summary;
          if (!summary || summary.num_replies <= 0) continue;
          if (
            root.is_own ||
            (userId != null && summary.latest_sender === userId) ||
            (summary.current_user_participated === true && userId == null)
          ) {
            entries.set(entry.id, entry);
          } else if (summary.current_user_participated === true && summary.num_replies > 1) {
            candidates.push({
              entry,
              revision: threadReplyRevision(summary),
            });
          }
        }
        this.remember(roomId, page.roots);
        const last = page.roots[page.roots.length - 1]?.thread_summary?.latest_timestamp;
        const reachedOlderActivity = last != null && last <= cutoff;
        from = reachedOlderActivity || page.next_batch === from ? null : page.next_batch;
      } while (from !== null && pages < MAX_DISCOVERY_PAGES);
      if (userId != null && candidates.length > 0) {
        const verified = await Promise.all(
          candidates.map(async ({ entry, revision }) => {
            try {
              const replies = await loadThreadReplies(this.core, roomId, entry.id, revision);
              return replies.length === 0 || replies.some((reply) => reply.sender === userId)
                ? entry
                : null;
            } catch {
              return entry;
            }
          })
        );
        if (generation !== this.generation) return;
        for (const entry of verified) {
          if (entry) entries.set(entry.id, entry);
        }
      }
      for (const entry of this.participated.get(roomId) ?? []) {
        if (
          entry.timestamp >= startedAt &&
          entry.timestamp > (entries.get(entry.id)?.timestamp ?? 0)
        ) {
          entries.set(entry.id, entry);
        }
      }
      if (gapCheck) {
        const before = this.participated.get(roomId) ?? [];
        const found = [...entries.values()].some(
          (entry) =>
            !before.some((known) => known.id === entry.id && known.timestamp >= entry.timestamp)
        );
        room.gapWait = found ? GAP_RECHECK_MS : Math.min(room.gapWait * 2, MAX_GAP_RECHECK_MS);
      }
      this.participated.set(roomId, [...entries.values()]);
      this.scheduleExpiry();
    } catch (error) {
      console.debug('[sable threads] sidebar activity unavailable', error);
      if (generation === this.generation) {
        room.stale = true;
        if (gapCheck) room.gapWait = Math.min(room.gapWait * 2, MAX_GAP_RECHECK_MS);
        this.noteGap(roomId);
      }
    } finally {
      if (generation === this.generation) void this.loadDetails(roomId, generation);
    }
  }

  private scheduleExpiry(): void {
    clearTimeout(this.expiryTimer);
    this.now = Date.now();
    let next = Infinity;
    for (const [roomId, entries] of [...this.participated, ...this.mentioned]) {
      for (const entry of entries) {
        const expires = this.activityTime(roomId, entry) + THREAD_ACTIVITY_WINDOW;
        if (expires > this.now) next = Math.min(next, expires);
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

  private async loadDetails(roomId: string, generation: number): Promise<void> {
    const details = this.details.get(roomId);
    const eventIds = [
      ...this.pins.filter((pin) => pin.room_id === roomId).map((pin) => pin.event_id),
      ...(this.mentioned.get(roomId) ?? []).map((entry) => entry.id),
    ].filter((eventId, index, all) => all.indexOf(eventId) === index && !details?.has(eventId));
    try {
      for (let offset = 0; offset < eventIds.length; offset += 50) {
        const roots = await this.core.rpc.timeline.eventItems({
          room_id: roomId,
          event_ids: eventIds.slice(offset, offset + 50),
        });
        if (generation !== this.generation) return;
        this.remember(roomId, roots);
      }
    } catch (error) {
      console.debug('[sable threads] pinned thread details unavailable', error);
    }
  }

  private async loadMentions(): Promise<void> {
    if (this.mentionsLoading) {
      this.mentionsPending = true;
      return;
    }
    const generation = this.generation;
    this.mentionsLoading = true;
    try {
      await firstRoomSettled;
      if (generation !== this.generation) return;
      const { items } = await this.core.rpc.notifications.inbox({
        filter: 'mentions',
        include_read: true,
        limit: MENTION_LIMIT,
        before_ts: null,
        room_id: null,
        query: null,
      });
      if (generation !== this.generation) return;
      const cutoff = Date.now() - THREAD_ACTIVITY_WINDOW;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulation before storing
      const rooms = new Map<string, Map<string, MentionEntry>>();
      for (const item of items) {
        if (item.thread_root === null || item.ts <= cutoff) continue;
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local accumulation before storing
        const threads = rooms.get(item.room_id) ?? new Map<string, MentionEntry>();
        const known = threads.get(item.thread_root);
        threads.set(item.thread_root, {
          id: item.thread_root,
          title: '',
          timestamp: Math.max(item.ts, known?.timestamp ?? 0),
          unread: !item.read || (known?.unread ?? false),
        });
        rooms.set(item.room_id, threads);
      }
      this.mentioned.clear();
      for (const [roomId, threads] of rooms) {
        this.mentioned.set(roomId, [...threads.values()]);
        void this.loadDetails(roomId, generation);
      }
      this.scheduleExpiry();
    } catch (error) {
      console.debug('[sable threads] thread mentions unavailable', error);
    } finally {
      if (generation === this.generation) {
        this.mentionsLoading = false;
        if (this.mentionsPending) {
          this.mentionsPending = false;
          void this.loadMentions();
        }
      }
    }
  }

  private async pullSidebar(syncGeneration: number): Promise<void> {
    const generation = this.generation;
    const revision = this.mutationRevision;
    try {
      const state = await this.core.rpc.account.threadSidebar();
      if (
        syncGeneration !== this.sync.generation ||
        generation !== this.generation ||
        this.pendingMutations > 0 ||
        revision !== this.mutationRevision
      ) {
        return;
      }
      this.confirmed = state;
      this.pins = state.pins;
      this.dismissed = state.dismissed;
      this.ready = true;
      for (const roomId of this.requested.keys()) void this.loadDetails(roomId, generation);
    } catch (error) {
      console.debug('[sable threads] sidebar state unavailable', error);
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
