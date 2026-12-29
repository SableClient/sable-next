// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test } from 'vitest';

import { preferences } from '#lib/settings/preferences.svelte.js';

import {
  backspace,
  cm,
  enter,
  indent,
  orderedList,
  replaceText,
  resetModel,
  sent,
  softBreak,
  tx,
  unindent,
  unorderedList,
} from './model-harness';

const defaultRichTextComposer = preferences.richTextComposer;

beforeEach(() => {
  preferences.richTextComposer = true;
});

afterEach(() => {
  resetModel();
  preferences.richTextComposer = defaultRichTextComposer;
});

test('creating an ordered list and writing', () => {
  const model = cm('|');
  orderedList(model);
  expect(tx(model)).toBe('<ol><li><p>|</p></li></ol>');
  replaceText(model, 'abcd');
  expect(tx(model)).toBe('<ol><li><p>abcd|</p></li></ol>');
  enter(model);
  expect(tx(model)).toBe('<ol><li><p>abcd</p></li><li><p>|</p></li></ol>');
  replaceText(model, 'efgh');
  expect(tx(model)).toBe('<ol><li><p>abcd</p></li><li><p>efgh|</p></li></ol>');
});

test('removing a list item', () => {
  let model = cm('<ol><li>abcd</li><li>|</li></ol>');
  enter(model);
  expect(tx(model)).toBe('<ol><li><p>abcd</p></li></ol><p>|</p>');
  expect(sent()).toBe(0);

  model = cm('<ol><li>abcd</li><li>|</li></ol>');
  backspace(model);
  expect(tx(model)).toBe('<ol><li><p>abcd|</p></li></ol>');

  model = cm('<ol><li>|</li></ol>');
  enter(model);
  expect(tx(model)).toBe('<p>|</p>');

  model = cm('<ol><li>|</li></ol>');
  backspace(model);
  expect(tx(model)).toBe('<p>|</p>');
});

test('backspacing at the start of the first item lifts it, then joins the previous block', () => {
  const model = cm('<p>Text</p><ul><li>|First</li><li>Second</li></ul>');
  backspace(model);
  expect(tx(model)).toBe('<p>Text</p><p>|First</p><ul><li><p>Second</p></li></ul>');
  backspace(model);
  expect(tx(model)).toBe('<p>Text|First</p><ul><li><p>Second</p></li></ul>');
});

test('entering with subsequent items', () => {
  const model = cm('<ol><li>abcd|</li><li>ef</li></ol>');
  enter(model);
  expect(tx(model)).toBe('<ol><li><p>abcd</p></li><li><p>|</p></li><li><p>ef</p></li></ol>');
});

test('entering mid text node', () => {
  const model = cm('<ol><li>ab|gh</li></ol>');
  enter(model);
  expect(tx(model)).toBe('<ol><li><p>ab</p></li><li><p>|gh</p></li></ol>');
});

test('entering mid text node with formatting', () => {
  const model = cm('<ol><li><strong>abc|def</strong></li></ol>');
  enter(model);
  expect(tx(model)).toBe(
    '<ol><li><p><strong>abc</strong></p></li><li><p><strong>|def</strong></p></li></ol>'
  );
});

test('entering mid text node with a selection', () => {
  const model = cm('<ol><li>ab{cdef}|gh</li></ol>');
  enter(model);
  expect(tx(model)).toBe('<ol><li><p>ab</p></li><li><p>|gh</p></li></ol>');
});

test('removing a trailing list item with the list toggle', () => {
  const model = cm('<ol><li>abc</li><li>|</li></ol>');
  orderedList(model);
  expect(tx(model)).toBe('<ol><li><p>abc</p></li></ol><p>|</p>');
});

test('removing a formatted trailing item with enter keeps the formatting', () => {
  const model = cm('<ol><li><strong>abc</strong></li><li><strong>|</strong></li></ol>');
  enter(model);
  expect(tx(model)).toBe('<ol><li><p><strong>abc</strong></p></li></ol><p>|</p>');
});

test('removing a trailing list item then typing', () => {
  const model = cm('<ol><li>abc</li><li>|</li></ol>');
  enter(model);
  replaceText(model, 'def');
  expect(tx(model)).toBe('<ol><li><p>abc</p></li></ol><p>def|</p>');
});

test('updating the list type', () => {
  const model = cm('<ol><li>ab</li><li>cd|</li></ol>');
  unorderedList(model);
  expect(tx(model)).toBe('<ul><li><p>ab</p></li><li><p>cd|</p></li></ul>');
  orderedList(model);
  expect(tx(model)).toBe('<ol><li><p>ab</p></li><li><p>cd|</p></li></ol>');
});

test('moving list item content out', () => {
  const model = cm('<ol><li>ab</li><li>cd|</li></ol>');
  orderedList(model);
  expect(tx(model)).toBe('<ol><li><p>ab</p></li></ol><p>cd|</p>');
});

test('appending a new list to the previous one', () => {
  const model = cm('<ol><li>ab</li></ol><p>cd|</p>');
  orderedList(model);
  expect(tx(model)).toBe('<ol><li><p>ab</p></li><li><p>cd|</p></li></ol>');
});

test('creating a list of a different type does not merge', () => {
  const model = cm('<ul><li>foo</li></ul><p>bar|</p>');
  orderedList(model);
  expect(tx(model)).toBe('<ul><li><p>foo</p></li></ul><ol><li><p>bar|</p></li></ol>');
});

test('creating a new list immediately after an old one joins them', () => {
  const model = cm('<p>abc|</p>');
  unorderedList(model);
  enter(model);
  enter(model);
  replaceText(model, 'def');
  unorderedList(model);
  expect(tx(model)).toBe('<ul><li><p>abc</p></li><li><p>def|</p></li></ul>');
});

test('indenting a single list item', () => {
  const model = cm('<ul><li>First item</li><li>Second item|</li><li>Third item</li></ul>');
  indent(model);
  expect(tx(model)).toBe(
    '<ul><li><p>First item</p><ul><li><p>Second item|</p></li></ul></li><li><p>Third item</p></li></ul>'
  );
});

test('indenting several list items', () => {
  const model = cm('<ul><li>First item</li><li>{Second item</li><li>Third item}|</li></ul>');
  indent(model);
  expect(tx(model)).toBe(
    '<ul><li><p>First item</p><ul><li><p>{Second item</p></li><li><p>Third item}|</p></li></ul></li></ul>'
  );
});

test('unindenting several items', () => {
  const model = cm(
    '<ul><li><p>First item</p><ul><li>{Second item</li><li>Third item}|</li></ul></li></ul>'
  );
  unindent(model);
  expect(tx(model)).toBe(
    '<ul><li><p>First item</p></li><li><p>{Second item</p></li><li><p>Third item}|</p></li></ul>'
  );
});

test('unindenting a middle list item', () => {
  const model = cm(
    '<ul><li><p>First item</p><ul><li>Second item</li><li>{Third item}|</li><li>Fourth item</li></ul></li></ul>'
  );
  unindent(model);
  expect(tx(model)).toBe(
    '<ul><li><p>First item</p><ul><li><p>Second item</p></li></ul></li><li><p>{Third item}|</p><ul><li><p>Fourth item</p></li></ul></li></ul>'
  );
});

test('a line break at the end of an item starts the next item', () => {
  const model = cm('<ul><li><p>one|</p></li></ul>');
  softBreak(model);
  expect(tx(model)).toBe('<ul><li><p>one</p></li><li><p>|</p></li></ul>');
  replaceText(model, 'two');
  expect(tx(model)).toBe('<ul><li><p>one</p></li><li><p>two|</p></li></ul>');
});

test('a line break on an empty last item leaves the list', () => {
  const model = cm('<ol><li><p>one</p></li><li><p>|</p></li></ol>');
  softBreak(model);
  expect(tx(model)).toBe('<ol><li><p>one</p></li></ol><p>|</p>');
  expect(sent()).toBe(0);
});

test('backspace on an empty item after a sublist moves into the sublist', () => {
  const model = cm('<ul><li><p>a</p><ul><li><p>one</p></li></ul></li><li><p>|</p></li></ul>');
  backspace(model);
  expect(tx(model)).toBe('<ul><li><p>a</p><ul><li><p>one|</p></li></ul></li></ul>');
});
