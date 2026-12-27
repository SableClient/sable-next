import { expect, test } from 'vitest';

import { rainbowHtml } from './rainbow';

test('markup in the text is escaped, not emitted', () => {
  expect(rainbowHtml('<')).toContain('&lt;');
  expect(rainbowHtml('<')).not.toContain('<b');
});

test('whitespace is passed through uncoloured', () => {
  const html = rainbowHtml('a b');

  expect(html.match(/data-mx-color/g)).toHaveLength(2);
  expect(html).toContain('</span> <span');
});

test('an emoji stays one character', () => {
  expect(rainbowHtml('👨‍👩‍👧').match(/data-mx-color/g)).toHaveLength(1);
  expect(rainbowHtml('é').match(/data-mx-color/g)).toHaveLength(1);
});
