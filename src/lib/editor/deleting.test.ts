// @vitest-environment happy-dom

import { afterEach, expect, test } from 'vitest';

import { backspace, cm, resetModel, tx } from './model-harness';

afterEach(resetModel);

test('deleting across two lists joins them', () => {
  const model = cm('<ol><li>1{1</li></ol><p>x</p><ol><li>2}|2</li></ol>');
  backspace(model);
  expect(tx(model)).toBe('<ol><li><p>1|2</p></li></ol>');
});

test('backspacing at the start of a heading turns it into a paragraph first', () => {
  const model = cm('<h1>|Title</h1>');
  backspace(model);
  expect(tx(model)).toBe('<p>|Title</p>');
});

test('backspacing at the start of a quote lifts the paragraph out', () => {
  const model = cm('<blockquote><p>|a</p></blockquote>');
  backspace(model);
  expect(tx(model)).toBe('<p>|a</p>');
});

test('backspacing the empty line after a quote removes the line', () => {
  const model = cm('<blockquote><p>a<br>b</p></blockquote><p>|</p>');
  backspace(model);
  expect(tx(model)).toBe('<blockquote><p>a<br>b|</p></blockquote>');
});
