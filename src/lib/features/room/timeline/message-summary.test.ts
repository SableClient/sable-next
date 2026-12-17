import { expect, test } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

import { messageSummary } from './message-summary';

const t = (key: string, options?: Record<string, unknown>) =>
  `${key}${options ? JSON.stringify(options) : ''}`;

function item(overrides: Partial<TimelineItemView>): TimelineItemView {
  return {
    content: {
      kind: 'message',
      body: 'hi',
      html: 'hi',
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
    thread_summary: null,
    reactions: [],
    shield: null,
    ...overrides,
  } as TimelineItemView;
}

const base = { replySender: null, linkPreviewTitles: [], shieldShown: false };

test('a plain message has no summary', () => {
  expect(messageSummary({ ...base, item: item({}) }, t)).toBe('');
});

test('lists the facts the row carries', () => {
  const summary = messageSummary(
    {
      item: item({
        content: { kind: 'file', filename: 'notes.pdf' } as TimelineItemView['content'],
        reactions: [
          { key: 'a', senders: ['@a', '@b'] },
          { key: 'b', senders: ['@c'] },
        ],
        thread_summary: { num_replies: 2 } as TimelineItemView['thread_summary'],
      }),
      replySender: 'Bob',
      linkPreviewTitles: ['Title'],
      shieldShown: false,
    },
    t
  );

  expect(summary).toBe(
    [
      'timeline.summaryReplyingTo{"name":"Bob"}',
      'timeline.summaryAttachments{"count":1,"names":"notes.pdf"}',
      'timeline.summaryLinkPreview{"titles":"Title"}',
      'timeline.summaryThread{"count":2}',
      'timeline.summaryReactions{"count":3}',
    ].join(', ')
  );
});
