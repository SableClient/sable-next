import { expect, test } from 'vitest';

import { toInitials } from './initials.js';

test('skips the matrix sigil rather than rendering it', () => {
  expect(toInitials('@kris:example.org')).toBe('K');
  expect(toInitials('#sable:sable.moe')).toBe('S');
  expect(toInitials('!abc:sable.moe')).toBe('A');
});

test('falls back to a question mark when there is nothing to show', () => {
  expect(toInitials(null)).toBe('?');
  expect(toInitials('   ')).toBe('?');
});

test('keeps a multi-code-point grapheme whole', () => {
  expect(toInitials('👩‍👩‍👧 family room')).toBe('👩‍👩‍👧');
  expect(toInitials('🇫🇷 france')).toBe('🇫🇷');
});
