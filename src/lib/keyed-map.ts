import { untrack } from 'svelte';
import type { SvelteMap } from 'svelte/reactivity';

export function syncKeyedMap<K, V>(
  map: SvelteMap<K, V>,
  entries: Iterable<readonly [K, V]>,
  equals: (previous: V, next: V) => boolean = Object.is
): void {
  untrack(() => {
    const seen = new Set<K>();
    for (const [key, value] of entries) {
      seen.add(key);
      if (!map.has(key) || !equals(map.get(key) as V, value)) map.set(key, value);
    }
    for (const key of map.keys()) if (!seen.has(key)) map.delete(key);
  });
}

export function shallowEqual<T extends object>(a: T, b: T): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}
