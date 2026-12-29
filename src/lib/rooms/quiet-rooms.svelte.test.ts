// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it } from 'vitest';

import {
  adoptQuietRooms,
  adoptShownRooms,
  quietRooms,
  setQuiet,
  setUnreadDot,
  shownRooms,
} from './quiet-rooms.svelte.js';

const room = '!room:example.org';

function reset(): void {
  adoptQuietRooms([]);
  adoptShownRooms([]);
  localStorage.clear();
}

beforeEach(reset);
afterEach(reset);

it('keeps a room on one list at a time', () => {
  setUnreadDot(room, 'hide');
  setUnreadDot(room, 'show');
  expect(quietRooms()).toEqual([]);
  expect(shownRooms()).toEqual([room]);

  setQuiet(room, true);
  expect(quietRooms()).toEqual([room]);
  expect(shownRooms()).toEqual([]);
});

it('lets the hidden list win when a synced document lists a room on both', () => {
  adoptShownRooms([room, '!other:example.org']);
  adoptQuietRooms([room]);
  expect(shownRooms()).toEqual(['!other:example.org']);

  adoptQuietRooms([]);
  adoptShownRooms([]);
  adoptQuietRooms([room]);
  adoptShownRooms([room]);
  expect(shownRooms()).toEqual([]);
});
