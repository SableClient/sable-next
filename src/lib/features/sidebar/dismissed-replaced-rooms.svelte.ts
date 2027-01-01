import { SvelteSet } from 'svelte/reactivity';

import { stringList } from '#lib/guards.js';
import { readJson, writeJson } from '#lib/platform/local-json.js';

const STORAGE_KEY = 'sable-dismissed-replaced-rooms';

const dismissed = new SvelteSet(readJson(STORAGE_KEY, stringList, []));

export function isReplacedRoomDismissed(roomId: string): boolean {
  return dismissed.has(roomId);
}

export function dismissReplacedRoom(roomId: string): void {
  dismissed.add(roomId);
  writeJson(STORAGE_KEY, [...dismissed], '[sable] dismissed replaced rooms not persisted');
}

const CLOSED_KEY = 'sable-replaced-rooms-closed';

let closed = $state(readJson(CLOSED_KEY, (value) => value === true, false));

export function replacedRoomsClosed(): boolean {
  return closed;
}

export function toggleReplacedRoomsClosed(): void {
  closed = !closed;
  writeJson(CLOSED_KEY, closed, '[sable] replaced rooms section state not persisted');
}
