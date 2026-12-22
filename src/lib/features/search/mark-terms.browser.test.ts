import { afterEach, expect, test, vi } from 'vitest';

import { markTerms } from './mark-terms.js';

function marked(): string[] {
  return [...(CSS.highlights.get('search-match') ?? [])].map((range) =>
    (range as Range).toString()
  );
}

afterEach(() => {
  document.body.replaceChildren();
});

test('every matching word is marked, also in text that arrives later', async () => {
  const node = document.createElement('div');
  node.innerHTML = '<p>Pizza <b>tonight</b></p>';
  document.body.append(node);

  const release = markTerms(['pizza', 'tonight'])(node);
  expect(marked()).toEqual(['Pizza', 'tonight']);

  node.append('more pizza');
  await vi.waitFor(() => {
    expect(marked()).toEqual(['Pizza', 'tonight', 'pizza']);
  });

  release?.();
  expect(marked()).toEqual([]);
});

test('one result leaving keeps the words of the others marked', () => {
  const [first, second] = ['pizza one', 'pizza two'].map((text) => {
    const node = document.createElement('div');
    node.textContent = text;
    document.body.append(node);
    return node;
  });
  const release = markTerms(['pizza'])(first);
  const releaseSecond = markTerms(['two'])(second);

  release?.();

  expect(marked()).toEqual(['two']);
  releaseSecond?.();
});
