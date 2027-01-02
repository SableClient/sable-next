import * as fc from 'fast-check';
import { expect, test } from 'vitest';

import { parseSearchQuery, searchOperators } from './search-query';

const operators = searchOperators();
const operator = fc.constantFrom(...operators);
const bareWord = fc
  .stringMatching(/^[a-zA-Z0-9]{1,12}$/)
  .filter((word) => !operators.some((name) => word.startsWith(name)));

const tokenSource = fc.record({
  operator,
  value: fc.stringMatching(/^[a-zA-Z0-9._-]{1,12}$/),
  negated: fc.boolean(),
});

function render(token: { operator: string; value: string; negated: boolean }): string {
  return `${token.negated ? '-' : ''}${token.operator}:${token.value}`;
}

test('every token the parser reports spans the text it was read from', async () => {
  await fc.assert(
    fc.property(fc.array(tokenSource, { maxLength: 6 }), bareWord, (tokens, trailing) => {
      const input = `${tokens.map(render).join(' ')} ${trailing}`;
      const parsed = parseSearchQuery(input);

      for (const token of parsed.tokens) {
        expect(input.slice(token.start, token.end)).toBe(render(token));
      }
    })
  );
});

test('free text never keeps a token that was recognised', async () => {
  await fc.assert(
    fc.property(fc.array(tokenSource, { maxLength: 6 }), bareWord, (tokens, trailing) => {
      const parsed = parseSearchQuery(`${tokens.map(render).join(' ')} ${trailing}`);

      for (const token of parsed.tokens) {
        expect(parsed.text).not.toContain(`${token.operator}:${token.value}`);
      }
      expect(parsed.text).toContain(trailing);
    })
  );
});

test('a quoted run is a phrase, and a minus-quoted run is an exclusion', async () => {
  await fc.assert(
    fc.property(bareWord, bareWord, (phrase, excluded) => {
      const parsed = parseSearchQuery(`"${phrase}" -"${excluded}"`);

      expect(parsed.phrases).toContain(phrase);
      expect(parsed.exclude).toContain(excluded);
    })
  );
});

test('parsing is idempotent over the text it leaves behind', async () => {
  await fc.assert(
    fc.property(fc.array(tokenSource, { maxLength: 6 }), bareWord, (tokens, trailing) => {
      const parsed = parseSearchQuery(`${tokens.map(render).join(' ')} ${trailing}`);
      const again = parseSearchQuery(parsed.text);

      expect(again.text).toBe(parsed.text);
      expect(again.tokens).toEqual([]);
    })
  );
});
