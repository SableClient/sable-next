import { expect, test } from 'vitest';

import { pronounField, pronounText } from './pronouns';

test('an untagged set is written without a language', () => {
  expect(pronounField(' she/her, FR:elle ,, tok:ona ')).toEqual([
    { summary: 'she/her' },
    { summary: 'elle', language: 'fr' },
    { summary: 'ona', language: 'tok' },
  ]);
});

test('formats a set back as the text that parses to it', () => {
  const sets = [
    { summary: 'they/them', language: 'en' },
    { summary: 'it/its', language: null },
  ];
  expect(pronounText(sets)).toBe('en:they/them, it/its');
});
