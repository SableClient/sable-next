import { expect, test } from 'vitest';

import { setPreference } from '#lib/settings/preferences.svelte.js';

import { adoptSpaceSorts, chooseSort, currentSort, parseSpaceSorts } from './space-sorts.svelte.js';

test('a sort chosen in a space stays in that space', () => {
  setPreference('spaceSort', 'canonical');
  adoptSpaceSorts([]);

  chooseSort('spaceSort', '!a:example.org', 'name-asc');

  expect(currentSort('spaceSort', '!a:example.org')).toBe('name-asc');
  expect(currentSort('spaceSort', '!b:example.org')).toBe('canonical');
});

test('unknown sorts from another build are dropped', () => {
  expect(parseSpaceSorts({ '!a:example.org': 'recent', '!b:example.org': 'newest' })).toEqual([
    ['!a:example.org', 'recent'],
  ]);
});
