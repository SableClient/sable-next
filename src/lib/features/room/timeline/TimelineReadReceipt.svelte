<script lang="ts">
  import { onDestroy } from 'svelte';

  import { windowActivity } from '#lib/platform/window-activity.js';
  import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';

  import { readReceiptEventId } from './timeline-format';

  const COALESCE_MS = 500;
  const RETRY_MS = [1_000, 5_000, 30_000];

  interface Receipt {
    eventId: string;
    roomId: string;
  }

  interface Props {
    timeline: RoomTimeline;
    roomId: string;
    /** The newest event whose row is fully scrolled past. */
    visibleEventId: string | null;
    atLatest?: boolean;
    enabled?: boolean;
    onRead: (eventId: string, roomId: string) => Promise<void>;
  }

  let {
    timeline,
    roomId,
    visibleEventId,
    atLatest = false,
    enabled = true,
    onRead,
  }: Props = $props();
  let historical = $derived(timeline.mode.kind === 'focused' && !atLatest);
  let active = $derived(windowActivity.active);
  let lastReadEventId: string | null = null;
  let readingEventId: string | null = null;
  let pending: Receipt | null = null;
  let coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  async function send(receipt: Receipt): Promise<void> {
    const { eventId } = receipt;
    readingEventId = eventId;
    try {
      await onRead(eventId, receipt.roomId);
      lastReadEventId = eventId;
      failures = 0;
    } catch (error) {
      console.debug('[sable timeline] read receipt failed, retrying', error);
      failures += 1;
      pending ??= receipt;
    } finally {
      if (readingEventId === eventId) readingEventId = null;
      if (failures === 0) flush();
      else coalesceTimer ??= setTimeout(flush, RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]);
    }
  }

  function flush(): void {
    clearTimeout(coalesceTimer);
    coalesceTimer = undefined;
    if (historical || !enabled) {
      pending = null;
      return;
    }
    const receipt = pending;
    if (!active || !receipt || readingEventId !== null) return;
    if (
      readReceiptEventId(timeline.items, {
        visibleEventId: receipt.eventId,
        documentVisible: true,
        lastReadEventId,
      }) !== receipt.eventId
    ) {
      pending = null;
      return;
    }
    pending = null;
    void send(receipt);
  }

  $effect(() => {
    if (historical || !enabled) {
      pending = null;
      clearTimeout(coalesceTimer);
      coalesceTimer = undefined;
      return;
    }
    const eventId = readReceiptEventId(timeline.items, {
      visibleEventId,
      documentVisible: active,
      lastReadEventId: pending?.eventId ?? readingEventId ?? lastReadEventId,
    });
    if (eventId && eventId !== readingEventId) pending = { eventId, roomId };
    if (active && pending && coalesceTimer === undefined) {
      coalesceTimer = setTimeout(flush, COALESCE_MS);
    }
  });

  // Leaving a room within the coalesce window would otherwise keep it unread.
  onDestroy(() => {
    clearTimeout(coalesceTimer);
    const receipt = pending;
    pending = null;
    if (!receipt || readingEventId !== null || !active || !enabled || historical) return;
    onRead(receipt.eventId, receipt.roomId).catch((error: unknown) => {
      console.debug('[sable timeline] read receipt on leave failed', error);
    });
  });
</script>
