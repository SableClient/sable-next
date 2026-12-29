import { expect, test } from 'vitest';

import {
  readCreate,
  readFounders,
  readReplacementId,
  readTombstone,
  replacementJoinRule,
} from './room-upgrade';
import { additionalCreatorsSupported } from './room-upgrade';

test('additional creators arrived in room version 12', () => {
  expect(additionalCreatorsSupported('11')).toBe(false);
  expect(additionalCreatorsSupported('12')).toBe(true);
  expect(additionalCreatorsSupported('org.matrix.msc4289.12')).toBe(true);
  expect(additionalCreatorsSupported('')).toBe(false);
});

test('a create event yields its version and predecessor', () => {
  expect(readCreate({ room_version: '10', predecessor: { room_id: '!old:example.org' } })).toEqual({
    version: '10',
    predecessor: '!old:example.org',
  });
});

test('a create event without a version is version 1', () => {
  expect(readCreate({})).toEqual({ version: '1', predecessor: null });
  expect(readCreate(null)).toEqual({ version: '1', predecessor: null });
  expect(readCreate('nonsense')).toEqual({ version: '1', predecessor: null });
});

test('a tombstone yields its replacement and message', () => {
  expect(readTombstone({ replacement_room: '!new:example.org', body: 'Moved' })).toEqual({
    replacement: '!new:example.org',
    body: 'Moved',
  });
});

test('an empty tombstone body falls back to nothing, not an empty line', () => {
  expect(readTombstone({ replacement_room: '!new:example.org', body: '' })).toEqual({
    replacement: '!new:example.org',
    body: null,
  });
});

test('a room with no tombstone has not been replaced', () => {
  expect(readTombstone(null)).toEqual({ replacement: null, body: null });
});

test('founders are the creator and the additional creators from version 12', () => {
  expect(
    readFounders({
      sender: '@alice:example.org',
      content: { room_version: '12', additional_creators: ['@bob:example.org', 7] },
    })
  ).toEqual(['@alice:example.org', '@bob:example.org']);
});

test('a room before version 12 has no founders', () => {
  expect(readFounders({ sender: '@alice:example.org', content: { room_version: '11' } })).toEqual(
    []
  );
  expect(readFounders(null)).toEqual([]);
});

test('a replacement is a room id, never an alias or a free string', () => {
  expect(readReplacementId(' !new:example.org ')).toBe('!new:example.org');
  expect(readReplacementId('!hashonlyv12')).toBe('!hashonlyv12');
  expect(readReplacementId('#room:example.org')).toBeNull();
  expect(readReplacementId('!has space:example.org')).toBeNull();
  expect(readReplacementId('')).toBeNull();
});

test('an archived room has no replacement to join', () => {
  expect(readTombstone({ replacement_room: '', body: 'This room has been archived.' })).toEqual({
    replacement: null,
    body: 'This room has been archived.',
  });
});

test('a replacement room keeps the join rule it can be created with', () => {
  expect(replacementJoinRule('restricted')).toBe('restricted');
  expect(replacementJoinRule('knock_restricted')).toBe('knock_restricted');
  expect(replacementJoinRule('invite')).toBe('invite');
  expect(replacementJoinRule('public')).toBeNull();
  expect(replacementJoinRule('private')).toBeNull();
  expect(replacementJoinRule('unknown')).toBeNull();
});
