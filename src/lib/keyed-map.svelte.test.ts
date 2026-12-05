// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { expect, test } from 'vitest';

import { shallowEqual, syncKeyedMap } from './keyed-map.js';

test('a reader of one key reruns only when that key changes', () => {
  const map = new SvelteMap<string, { count: number }>();
  syncKeyedMap(map, [
    ['a', { count: 1 }],
    ['b', { count: 1 }],
  ]);
  const reads: (number | undefined)[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      reads.push(map.get('a')?.count);
    });
  });
  flushSync();

  syncKeyedMap(
    map,
    [
      ['a', { count: 1 }],
      ['b', { count: 2 }],
    ],
    shallowEqual
  );
  flushSync();
  expect(reads).toEqual([1]);

  syncKeyedMap(map, [['a', { count: 3 }]], shallowEqual);
  flushSync();
  expect(reads).toEqual([1, 3]);
  expect([...map.keys()]).toEqual(['a']);
  stop();
});
