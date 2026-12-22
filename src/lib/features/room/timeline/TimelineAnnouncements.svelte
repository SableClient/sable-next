<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { TimelineItemView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { TimelineArrivals } from '#lib/timeline/timeline-arrivals.js';
  import { arrivalAnnouncement } from '#lib/timeline/timeline-announcement.js';
  import { sendStatus } from './send-status';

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
  const core = useCoreClient();
  const openedAt = Date.now();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never read reactively
  const failedById = new Map<string, boolean>();
  const messages = announcer();
  const failures = announcer();

  function announcer() {
    let text = $state('');
    let pending: ReturnType<typeof setTimeout> | undefined;
    return {
      get text() {
        return text;
      },
      // Setting identical text on a live region is not spoken again, so it is cleared first.
      announce(next: string): void {
        this.clear();
        pending = setTimeout(() => {
          text = next;
        }, REANNOUNCE_DELAY_MS);
      },
      clear(): void {
        clearTimeout(pending);
        text = '';
      },
    };
  }

  function hasNewFailure(items: readonly TimelineItemView[], accountLocked: boolean): boolean {
    let found = false;
    for (const { id, send_state, timestamp } of items) {
      const status = sendStatus(send_state, accountLocked);
      if (status === null) continue;
      const failed = status === 'failed';
      const before = failedById.get(id) ?? timestamp < openedAt;
      if (failed && !before) found = true;
      failedById.set(id, failed);
    }
    return found;
  }

  onDestroy(() => {
    messages.clear();
    failures.clear();
  });

  $effect(() => {
    const items = timeline.items;
    const enabled = timeline.hasSnapshot && timeline.mode.kind !== 'focused';
    const paginating = timeline.forwardPagination === 'loading';
    const accountLocked = core.accountLocked;
    untrack(() => {
      if (!enabled) {
        arrivals.reset();
        messages.clear();
        failures.clear();
        return;
      }
      const visible = new Set(visibleItems.map((item) => item.id));
      const incoming = arrivals.update(items).filter((item) => visible.has(item.id));
      if (hasNewFailure(items, accountLocked)) failures.announce(i18n.t('timeline.sendFailed'));
      if (incoming.length === 0 || paginating) return;
      messages.announce(arrivalAnnouncement(incoming, atLiveEdge, i18n.t));
    });
  });
</script>

<div class="screen-reader-only" data-timeline-announcements aria-live="polite" aria-atomic="true">
  {messages.text}
</div>
<div class="screen-reader-only" data-send-failure-announcements aria-live="polite">
  {failures.text}
</div>
