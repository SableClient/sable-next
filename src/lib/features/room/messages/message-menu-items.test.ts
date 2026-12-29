import { expect, test } from 'vitest';

import { messageMenuRows } from './message-menu-items.js';

test('a link under the cursor adds a row beside the message permalink', () => {
  const rows = messageMenuRows({
    onCopyHref: () => {},
    onShareHref: () => {},
    onCopyLink: () => {},
  });

  expect(rows.map((row) => [row.key, row.label])).toEqual([
    ['href', 'timeline.copyLink'],
    ['share-href', 'timeline.shareLink'],
    ['link', 'timeline.copyExternalLink'],
  ]);
});

test('an action with no handler contributes no row', () => {
  expect(messageMenuRows({})).toEqual([]);
});

test('mark unread is offered only when the room can carry it', () => {
  const rows = messageMenuRows({ onMarkUnread: () => {} });

  expect(rows.map((row) => row.key)).toEqual(['mark-unread']);
  expect(rows[0].label).toBe('timeline.markUnread');
  expect(messageMenuRows({ onReply: () => {} }).some((row) => row.key === 'mark-unread')).toBe(
    false
  );
});

test('banning the sender with Meowlnir sits with report, marked as destructive', () => {
  const rows = messageMenuRows({ onReport: () => {}, onMeowlnirBan: () => {} });

  expect(rows.map((row) => [row.key, row.destructive ?? false, row.separated ?? false])).toEqual([
    ['report', false, true],
    ['meowlnir-ban', true, false],
  ]);
});
