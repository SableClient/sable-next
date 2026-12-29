import { expect, test } from 'vitest';

import { escapeHtml, rainbowHtml } from './rainbow';

test('markup in the text is escaped, not emitted', () => {
  expect(escapeHtml('<b>&"</b>')).toBe('&lt;b&gt;&amp;&quot;&lt;/b&gt;');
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
