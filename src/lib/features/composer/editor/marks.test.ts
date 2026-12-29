// @vitest-environment happy-dom

import { afterEach, expect, test } from 'vitest';

import {
  bold,
  cm,
  enter,
  italic,
  replaceText,
  resetModel,
  softBreak,
  strike,
  tx,
} from './model-harness';
import { preferences } from '#lib/settings/preferences.svelte.js';

afterEach(() => {
  preferences.enterForNewline = 'send';
  resetModel();
});

test('bolding a selection adds strong tags', () => {
  let model = cm('<p>aa{bb}|cc</p>');
  bold(model);
  expect(tx(model)).toBe('<p>aa<strong>{bb}|</strong>cc</p>');

  model = cm('<p>aa|{bb}cc</p>');
  bold(model);
  expect(tx(model)).toBe('<p>aa<strong>|{bb}</strong>cc</p>');
});

test('a mixed selection is unbolded as a whole first, then bolded as a whole', () => {
  const model = cm('<p>aa<em>{b<strong>bc}|</strong></em>c</p>');
  bold(model);
  expect(tx(model)).toBe('<p>aa<em>{bbc}|</em>c</p>');
  bold(model);
  expect(tx(model)).toBe('<p>aa<strong><em>{bbc}|</em></strong>c</p>');
});

test('formatting with a collapsed selection applies to what is typed next', () => {
  const model = cm('<p>aaa|bbb</p>');
  bold(model);
  italic(model);
  expect(tx(model)).toBe('<p>aaa|bbb</p>');
  replaceText(model, 'ccc');
  expect(tx(model)).toBe('<p>aaa<strong><em>ccc|</em></strong>bbb</p>');
});

test('a mark survives a soft line break', () => {
  const model = cm('<p>|</p>');
  strike(model);
  replaceText(model, 'foo');
  expect(tx(model)).toBe('<p><del>foo|</del></p>');
  softBreak(model);
  replaceText(model, 'bar');
  expect(tx(model)).toBe('<p><del>foo<br>bar|</del></p>');
});

test('a mark survives enter when enter makes newlines', () => {
  preferences.enterForNewline = 'newline';
  const model = cm('<p>|</p>');
  strike(model);
  replaceText(model, 'foo');
  enter(model);
  replaceText(model, 'bar');
  expect(tx(model)).toBe('<p><del>foo<br>bar|</del></p>');
});
