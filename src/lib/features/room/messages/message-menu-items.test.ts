import { expect, test } from 'vitest';

import { messageMenuRows } from './message-menu-items.js';

test('reply offers one row, not a second that claims to open a thread', () => {
  const rows = messageMenuRows({ onReply: () => {} });

  expect(rows.map((row) => row.key)).toEqual(['reply']);
});

test('bookmark reads back the state it was given', () => {
  const bookmarked = messageMenuRows({ onBookmark: () => {}, bookmarked: true });
  const plain = messageMenuRows({ onBookmark: () => {}, bookmarked: false });

  expect(bookmarked.find((row) => row.key === 'bookmark')?.label).toBe(
    'timeline.unbookmarkMessage'
  );
  expect(plain.find((row) => row.key === 'bookmark')?.label).toBe('timeline.bookmarkMessage');
});

test('message permalinks are labelled separately from body links', () => {
  const rows = messageMenuRows({ onCopyLink: () => {} });

  expect(rows.find((row) => row.key === 'link')?.label).toBe('timeline.copyExternalLink');
});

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

test('version history sits with the other inspection rows', () => {
  const rows = messageMenuRows({
    onReadReceipts: () => {},
    onEditHistory: () => {},
    onViewSource: () => {},
  });

  expect(rows.map((row) => row.key)).toEqual(['receipts', 'edit-history', 'source']);
  expect(rows[1].label).toBe('timeline.editHistory');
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

test('the gif row reads back whether the gif is already saved', () => {
  const saved = messageMenuRows({ onFavoriteGif: () => {}, gifFavorited: true });
  const unsaved = messageMenuRows({ onFavoriteGif: () => {} });

  expect(saved[0]?.label).toBe('composer.gifUnfavorite');
  expect(unsaved[0]?.label).toBe('composer.gifFavorite');
});

test('banning the sender with Meowlnir sits with report, marked as destructive', () => {
  const rows = messageMenuRows({ onReport: () => {}, onMeowlnirBan: () => {} });

  expect(rows.map((row) => [row.key, row.destructive ?? false, row.separated ?? false])).toEqual([
    ['report', false, true],
    ['meowlnir-ban', true, false],
  ]);
});

test('select row appears separated before mark unread when provided', () => {
  const withUnread = messageMenuRows({ onSelect: () => {}, onMarkUnread: () => {} });
  expect(withUnread.map((row) => [row.key, row.label, row.separated ?? false])).toEqual([
    ['select', 'timeline.selectMessage', true],
    ['mark-unread', 'timeline.markUnread', false],
  ]);

  const selectOnly = messageMenuRows({ onSelect: () => {} });
  expect(selectOnly.map((row) => [row.key, row.separated ?? false])).toEqual([['select', true]]);
});
