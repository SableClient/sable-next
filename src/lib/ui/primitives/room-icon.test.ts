import { expect, test } from 'vitest';

import { roomIconOverlay, type RoomIconShape } from './room-icon.js';

function shape(overrides: Partial<RoomIconShape>): RoomIconShape {
  return { roomKind: 'text', hasParent: false, joinRule: null, ...overrides };
}

test('a room in a space is only badged when it says something unusual', () => {
  expect(roomIconOverlay(shape({ hasParent: true, joinRule: 'restricted' }))).toBeNull();
  expect(roomIconOverlay(shape({ hasParent: true, joinRule: 'public' }))).toBe('globe');
  expect(roomIconOverlay(shape({ hasParent: true, joinRule: 'invite' }))).toBe('lock');
});

test('a private space is locked, an unmarked space is not', () => {
  expect(roomIconOverlay(shape({ roomKind: 'space', joinRule: 'invite' }))).toBe('lock');
  expect(roomIconOverlay(shape({ roomKind: 'space', joinRule: 'restricted' }))).toBeNull();
});
