import type { CoreClient } from '#lib/core/client.svelte.js';
import { openLatest } from '#lib/core/view-subscription.js';
import type { CalendarView } from '#src/generated/protocol';

export function openCalendar(
  core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>,
  roomId: string,
  apply: (calendar: CalendarView | null, failed: boolean) => void
): () => void {
  return openLatest(core, {
    open: () => core.rpc.calendar.subscribe({ room_id: roomId }),
    select: (event) => (event.type === 'calendar_view' ? event : null),
    show: ({ calendar, failed }) => {
      apply(calendar, failed);
    },
    failed: (error) => {
      console.warn('[sable calendar] loading events failed', error);
      apply(null, true);
    },
  });
}
