import { expect, test } from 'vitest';

import { parseSpaceSorts } from './space-sorts.svelte.js';

test('unknown sorts from another build are dropped', () => {
  expect(parseSpaceSorts({ '!a:example.org': 'recent', '!b:example.org': 'newest' })).toEqual([
    ['!a:example.org', 'recent'],
  ]);
});
