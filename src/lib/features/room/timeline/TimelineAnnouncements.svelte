<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { TimelineItemView } from '#src/generated/protocol';
  import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { TimelineArrivals } from '#lib/timeline/timeline-arrivals.js';
  import { arrivalAnnouncement } from '#lib/timeline/timeline-announcement.js';

  let {
    timeline,
    visibleItems,
    atLiveEdge = false,
  }: {
    timeline: RoomTimeline;
    visibleItems: readonly TimelineItemView[];
    atLiveEdge?: boolean;
  } = $props();
  const REANNOUNCE_DELAY_MS = 100;
  const arrivals = new TimelineArrivals();
  let text = $state('');
  let pending: ReturnType<typeof setTimeout> | undefined;

  // Setting identical text on a live region is not spoken again, so it is cleared first.
  function announce(next: string): void {
    clearTimeout(pending);
    text = '';
    pending = setTimeout(() => {
      text = next;
    }, REANNOUNCE_DELAY_MS);
  }

  onDestroy(() => {
    clearTimeout(pending);
  });

  $effect(() => {
    const items = timeline.items;
    const enabled = timeline.hasSnapshot && timeline.mode.kind !== 'focused';
    const paginating = timeline.forwardPagination === 'loading';
    untrack(() => {
      if (!enabled) {
        arrivals.reset();
        clearTimeout(pending);
        text = '';
        return;
      }
      const visible = new Set(visibleItems.map((item) => item.id));
      const incoming = arrivals.update(items).filter((item) => visible.has(item.id));
      if (incoming.length === 0 || paginating) return;
      announce(arrivalAnnouncement(incoming, atLiveEdge, i18n.t));
    });
  });
</script>

<div class="screen-reader-only" data-timeline-announcements aria-live="polite" aria-atomic="true">
  {text}
</div>
