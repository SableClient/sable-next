import { expect, test } from 'vitest';

import { faviconState } from './favicon';

test('a mention wins over an ordinary unread', () => {
  expect(faviconState(true, true, false)).toBe('highlight');
  expect(faviconState(true, true, true)).toBe('highlight');
});

test('mentions only leaves an ordinary unread unbadged', () => {
  expect(faviconState(true, false, true)).toBe('idle');
  expect(faviconState(true, false, false)).toBe('unread');
});
