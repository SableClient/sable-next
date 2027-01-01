<script lang="ts">
  import { startOfDay } from '#lib/day.js';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { formatTime } from '#lib/ui/date-time.js';
  import { windowActivity } from '#lib/platform/window-activity.js';
  import { agenda, readEntries, type CalendarItem } from '#lib/calendar/calendar-events.js';
  import { openCalendar } from '#lib/calendar/open-calendar.js';

  interface Props {
    roomId: string;
  }

  let { roomId }: Props = $props();

  const core = useCoreClient();

  let items = $state.raw<CalendarItem[]>([]);
  let now = $state(Date.now());

  $effect(() =>
    openCalendar(core, roomId, (calendar) => {
      if (calendar === null) return;
      items = readEntries(calendar.entries);
      now = Date.now();
    })
  );

  $effect(() => {
    if (!windowActivity.visible) return;
    now = Date.now();
    const tick = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(tick);
  });

  let today = $derived(
    agenda(items, startOfDay(now), startOfDay(now, 1)).filter((occurrence) => occurrence.end > now)
  );
  let next = $derived(today[0]);
</script>

{#if next}
  <span class="calendar-row-event">
    {next.item.all_day ? i18n.t('calendar.allDay') : formatTime(next.start)}
    {next.item.title || i18n.t('calendar.untitled')}
    {#if today.length > 1}
      · {i18n.t('calendar.more', { count: today.length - 1 })}
    {/if}
  </span>
{/if}

<style>
  .calendar-row-event {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-400);
    line-height: var(--line-height-small);
    margin-top: calc(-1 * var(--space-050));
    min-width: 0;
    opacity: var(--opacity-p300);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
