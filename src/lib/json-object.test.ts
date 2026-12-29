import { expect, test } from 'vitest';

import { parseJsonObject } from './json-object';

test('rejects malformed JSON and anything that is not an object', () => {
  for (const text of ['{', '[]', 'null', '1', '"x"', 'true']) {
    expect(parseJsonObject(text)).toBeNull();
  }
});
