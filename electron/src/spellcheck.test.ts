import { expect, test } from 'vitest';

import { spellCheckerLanguages } from './spellcheck';

const available = ['de', 'en', 'en-GB', 'en-US'];

test('picks one dictionary per language', () => {
  expect(spellCheckerLanguages(['en-GB', 'en'], available)).toEqual(['en-GB']);
  expect(spellCheckerLanguages(['en-US', 'en'], available)).toEqual(['en-US']);
});
