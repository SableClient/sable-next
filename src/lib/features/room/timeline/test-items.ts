import type { TimelineItemView } from '#src/generated/protocol';

import { previewMessage } from './preview-message.js';

export function timelineItem(
  id: string,
  body = id,
  options: { eventId?: string; sender?: string; timestamp?: number } = {}
): TimelineItemView {
  return previewMessage(id, body, {
    event_id: options.eventId ?? `$${id}`,
    sender: options.sender ?? '@alice:example.org',
    sender_name: 'Alice',
    timestamp: options.timestamp ?? 0,
  });
}
