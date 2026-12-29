import { expect, test } from 'vitest';

import { validateRoomAliasLocalpart } from './room-alias-localpart';

test('accepts a plain localpart', () => {
  expect(validateRoomAliasLocalpart('general')).toBeNull();
});

test('rejects a colon, which would split the alias early', () => {
  expect(validateRoomAliasLocalpart('general:extra')).toBe('colon');
});

test('rejects control characters', () => {
  expect(validateRoomAliasLocalpart(`${String.fromCharCode(0)}general`)).toBe('control');
  expect(validateRoomAliasLocalpart(`general${String.fromCharCode(7)}`)).toBe('control');
});
