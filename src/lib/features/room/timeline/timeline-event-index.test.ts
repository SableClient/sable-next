import { expect, test } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

import {
  editedBody,
  isEditEvent,
  redactionTarget,
  relationOf,
  TimelineEventIndex,
} from './timeline-event-index';

function hidden(
  eventId: string,
  eventType: string,
  content: unknown,
  timestamp = 0,
  redacts: string | null = null
): TimelineItemView {
  return {
    id: eventId,
    event_id: eventId,
    timestamp,
    content: { kind: 'hidden_event', event_type: eventType, content, redacts },
  } as TimelineItemView;
}

function edit(eventId: string, target: string, body: string, timestamp: number): TimelineItemView {
  return hidden(
    eventId,
    'm.room.message',
    {
      body: `* ${body}`,
      'm.new_content': { body },
      'm.relates_to': { rel_type: 'm.replace', event_id: target },
    },
    timestamp
  );
}

test('reads the relation, the replacement body and the redacted event', () => {
  const first = edit('$e1', '$m', 'one', 1);
  expect(relationOf(first.content.kind === 'hidden_event' ? first.content.content : null)).toEqual({
    eventId: '$m',
    relType: 'm.replace',
  });
  expect(isEditEvent(first)).toBe(true);
  expect(isEditEvent(hidden('$r', 'm.reaction', {}))).toBe(false);
  expect(editedBody({ 'm.new_content': { body: 'one' } })).toBe('one');
  expect(redactionTarget(hidden('$x', 'm.room.redaction', {}, 0, '$old'))).toBe('$old');
  expect(redactionTarget(hidden('$x', 'm.room.redaction', { redacts: '$v11' }))).toBe('$v11');
});

test('an edit diffs against the edit before it', () => {
  const message = { id: '$m', event_id: '$m', content: { kind: 'message' } } as TimelineItemView;
  const first = edit('$e1', '$m', 'one', 1);
  const second = edit('$e2', '$m', 'two', 2);
  const other = edit('$e3', '$n', 'three', 1);
  const index = new TimelineEventIndex([message], [second, other, first]);

  expect(index.get('$m')).toBe(message);
  expect(index.get('$e2')).toBe(second);
  expect(index.editBefore(second)).toBe(first);
  expect(index.editBefore(first)).toBeNull();
});

function deleted(sender: string, redactedBy?: string): TimelineItemView {
  return {
    id: '$msg',
    event_id: '$msg',
    sender,
    content: { kind: 'redacted', reason: null, redacted_by: redactedBy },
  } as TimelineItemView;
}

test('a redaction reason is found by the event it redacted', () => {
  const index = new TimelineEventIndex(
    [],
    [
      hidden('$x', 'm.room.redaction', { reason: 'spam' }, 0, '$old'),
      hidden('$y', 'm.room.redaction', { reason: '  ' }, 0, '$blank'),
    ]
  );

  expect(index.redactionReason('$old')).toBe('spam');
  expect(index.redactionReason('$blank')).toBeNull();
  expect(index.redactionReason('$other')).toBeNull();
});

test('a deletion names its redactor unless the author made it', () => {
  const redaction = (sender: string) =>
    ({ ...hidden('$x', 'm.room.redaction', {}, 0, '$msg'), sender }) as TimelineItemView;

  const live = new TimelineEventIndex([], [redaction('@mod:x')]);
  expect(live.redactor(deleted('@alice:x'))).toBe('@mod:x');
  expect(live.redactor(deleted('@mod:x'))).toBeNull();

  const loaded = new TimelineEventIndex([], []);
  expect(loaded.redactor(deleted('@alice:x', '@mod:x'))).toBe('@mod:x');
  expect(loaded.redactor(deleted('@alice:x'))).toBeNull();
});
