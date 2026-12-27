import type { TimelineItemView } from '#src/generated/protocol';

import { virtualItem } from './timeline-format.js';

export function previewMessage(
  id: string,
  body: string,
  fields: Partial<TimelineItemView> = {}
): TimelineItemView {
  return {
    ...virtualItem(id, {
      kind: 'message',
      body,
      html: body,
      msgtype: 'text',
      edited: false,
      jumbo: null,
    }),
    row: 'message',
    forwardable: true,
    redactable: true,
    ...fields,
  };
}
