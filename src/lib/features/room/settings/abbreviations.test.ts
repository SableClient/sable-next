import { expect, test } from 'vitest';

import { abbreviationKey, splitTerms, upsertAbbreviation } from './abbreviations';

test('keys an uncased term case-insensitively and a cased term exactly', () => {
  expect(abbreviationKey({ term: 'Do', definition: '', cased: false, link: null })).toBe(
    abbreviationKey({ term: 'do', definition: '', cased: false, link: null })
  );
  expect(abbreviationKey({ term: 'DO', definition: '', cased: true, link: null })).not.toBe(
    abbreviationKey({ term: 'DO', definition: '', cased: false, link: null })
  );
});

test('upsert appends a new abbreviation', () => {
  expect(
    upsertAbbreviation(
      [{ term: 'MSC', definition: 'Matrix Spec Change', cased: false, link: null }],
      null,
      {
        term: 'PR',
        definition: 'Pull request',
        cased: false,
        link: null,
      }
    )
  ).toEqual([
    { term: 'MSC', definition: 'Matrix Spec Change', cased: false, link: null },
    { term: 'PR', definition: 'Pull request', cased: false, link: null },
  ]);
});

test('upsert replaces the entry being edited, even when its term changes', () => {
  expect(
    upsertAbbreviation(
      [
        { term: 'MSC', definition: 'Matrix Spec Change', cased: false, link: null },
        { term: 'PR', definition: 'Pull request', cased: false, link: null },
      ],
      abbreviationKey({ term: 'PR', definition: 'Pull request', cased: false, link: null }),
      { term: 'PRs', definition: 'Pull requests', cased: false, link: null }
    )
  ).toEqual([
    { term: 'MSC', definition: 'Matrix Spec Change', cased: false, link: null },
    { term: 'PRs', definition: 'Pull requests', cased: false, link: null },
  ]);
});

test('upsert replaces an uncased term regardless of its casing', () => {
  expect(
    upsertAbbreviation([{ term: 'MSC', definition: 'old', cased: false, link: null }], null, {
      term: 'msc',
      definition: 'new',
      cased: false,
      link: null,
    })
  ).toEqual([{ term: 'msc', definition: 'new', cased: false, link: null }]);
});

test('upsert keeps an edited abbreviation in place', () => {
  expect(
    upsertAbbreviation(
      [
        { term: 'one', definition: 'first', cased: false, link: null },
        { term: 'B', definition: 'old', cased: false, link: null },
        { term: 'C', definition: 'third', cased: false, link: null },
      ],
      abbreviationKey({ term: 'B', definition: 'old', cased: false, link: null }),
      { term: 'B', definition: 'new', cased: false, link: null }
    )
  ).toEqual([
    { term: 'one', definition: 'first', cased: false, link: null },
    { term: 'B', definition: 'new', cased: false, link: null },
    { term: 'C', definition: 'third', cased: false, link: null },
  ]);
});

test('upsert lets a cased term and an uncased term share the same letters', () => {
  expect(
    upsertAbbreviation([{ term: 'do', definition: 'to do', cased: false, link: null }], null, {
      term: 'DO',
      definition: 'Digital Ocean',
      cased: true,
      link: null,
    })
  ).toEqual([
    { term: 'do', definition: 'to do', cased: false, link: null },
    { term: 'DO', definition: 'Digital Ocean', cased: true, link: null },
  ]);
});

test('splits comma-separated terms and drops empties', () => {
  expect(splitTerms(' id1, id1/ ,, ')).toEqual(['id1', 'id1/']);
  expect(splitTerms(',')).toEqual([]);
});
