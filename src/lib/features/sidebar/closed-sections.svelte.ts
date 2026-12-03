import { SvelteSet } from 'svelte/reactivity';

import { stringList } from '#lib/guards.js';
import { readJson, writeJson } from '#lib/platform/local-json.js';

const STORAGE_KEY = 'sable-closed-room-sections';

const closed = new SvelteSet(readJson(STORAGE_KEY, stringList, []));

export function sectionClosed(key: string): boolean {
  return closed.has(key);
}

export function toggleSection(key: string): void {
  if (!closed.delete(key)) closed.add(key);
  writeJson(STORAGE_KEY, [...closed], '[sable] closed room sections not persisted');
}
