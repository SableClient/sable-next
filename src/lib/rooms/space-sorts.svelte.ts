import { SvelteMap } from 'svelte/reactivity';

import { readJson, writeJson } from '#lib/platform/local-json.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

import { SPACE_SORTS, type SpaceSort } from './room-sort.js';

const STORAGE_KEY = 'sable-space-sorts';

const sorts = new SvelteMap<string, SpaceSort>(readJson(STORAGE_KEY, parseSpaceSorts, []));

export function parseSpaceSorts(value: unknown): [string, SpaceSort][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];

  return Object.entries(value).flatMap(([spaceId, sort]) => {
    const known = SPACE_SORTS.find((entry) => entry === sort);
    return known === undefined ? [] : [[spaceId, known] as [string, SpaceSort]];
  });
}

export function spaceSorts(): Record<string, SpaceSort> {
  return Object.fromEntries(sorts);
}

export function adoptSpaceSorts(entries: [string, SpaceSort][]): void {
  sorts.clear();
  for (const [spaceId, sort] of entries) sorts.set(spaceId, sort);
  persist();
}

function persist(): void {
  writeJson(STORAGE_KEY, Object.fromEntries(sorts), '[sable nav] space sorts not stored');
}

export type SortKey = 'directSort' | 'roomSort' | 'spaceSort';

export function currentSort(key: SortKey, spaceId: string | null): SpaceSort {
  if (key === 'spaceSort' && spaceId !== null) return sorts.get(spaceId) ?? preferences.spaceSort;
  return preferences[key];
}

export function chooseSort(key: SortKey, spaceId: string | null, sort: SpaceSort): void {
  if (key !== 'spaceSort') {
    if (sort !== 'canonical') setPreference(key, sort);
  } else if (spaceId === null) {
    setPreference(key, sort);
  } else {
    sorts.set(spaceId, sort);
    persist();
  }
}
