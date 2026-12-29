import { expect, test } from 'vitest';

import { parseSearchQuery } from './search-query';
import { chipText, composeQuery, splitTokenField } from './token-field';

function split(query: string) {
  const { chips, draft } = splitTokenField(query, parseSearchQuery(query));
  return { chips: chips.map((chip) => chipText(query, chip)), draft };
}

function roundTrip(query: string): string {
  const { chips, draft } = split(query);
  return composeQuery(chips, draft);
}

test('the operator under the caret stays in the draft so it can be completed', () => {
  expect(split('deploy in:Ran')).toEqual({ chips: [], draft: 'deploy in:Ran' });
});

test('a trailing space commits the operator to a chip', () => {
  expect(split('deploy in:Random ')).toEqual({ chips: ['in:Random'], draft: 'deploy ' });
});

test('an operator followed by more words is committed', () => {
  expect(split('in:Random deploy')).toEqual({ chips: ['in:Random'], draft: 'deploy' });
});

test('several committed operators all become chips', () => {
  expect(split('in:Random from:ada deploy')).toEqual({
    chips: ['in:Random', 'from:ada'],
    draft: 'deploy',
  });
});

test('a quoted value keeps its quotes in the chip text', () => {
  expect(split('in:"Design crew" deploy')).toEqual({
    chips: ['in:"Design crew"'],
    draft: 'deploy',
  });
});

test('a word before a chip is hoisted behind it', () => {
  expect(roundTrip('deploy in:Random ')).toBe('in:Random deploy ');
});

test('the first pass preserves the query, not just the second', () => {
  for (const query of [
    'deploy',
    'deploy in:Ran',
    'in:Random deploy',
    'in:Random hello  world',
    'in:Random from:ada ',
    'in:"Design crew" -from:ada deploy',
    'in:Random  ',
  ]) {
    expect(roundTrip(query)).toBe(query);
  }
});

test('a phrase is not a chip', () => {
  expect(split('"exact phrase" deploy')).toEqual({ chips: [], draft: '"exact phrase" deploy' });
});

test('an unsupported operator is not a chip', () => {
  expect(split('-before:2026-01-01 deploy')).toEqual({
    chips: [],
    draft: '-before:2026-01-01 deploy',
  });
});
