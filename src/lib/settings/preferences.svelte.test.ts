import { expect, test } from 'vitest';

import { preferences } from './preferences.svelte.js';
import { sanitize } from './definitions.js';

test('keeps a saved call input mode and rejects unknown values', () => {
  expect(sanitize({ callInputMode: 'push-to-talk' }, preferences).callInputMode).toBe(
    'push-to-talk'
  );
  expect(sanitize({ callInputMode: 'unknown' }, preferences).callInputMode).toBe('voice-activity');
});

test.each([
  [true, 'on'],
  [false, 'off'],
] as const)('migrates media loading %s as %s', (stored, expected) => {
  expect(sanitize({ mediaAutoLoad: stored }, preferences).mediaAutoLoad).toBe(expected);
});

test.each(['fontFamily', 'fontFamilyMono'] as const)(
  'keeps the saved %s across a reload',
  (key) => {
    expect(sanitize({ [key]: 'IBM Plex Mono' }, { ...preferences, [key]: '' })[key]).toBe(
      'IBM Plex Mono'
    );
  }
);

test('an older button order gains the persona and format buttons at the end', () => {
  expect(
    sanitize({ composerButtonOrder: ['emoticon', 'gif', 'sticker'] }, preferences)
      .composerButtonOrder
  ).toEqual(['emoticon', 'gif', 'sticker', 'persona', 'format']);
});

test('reads a stored boolean enterForNewline as its enum equivalent', () => {
  expect(sanitize({ enterForNewline: true }, preferences).enterForNewline).toBe('newline');
  expect(sanitize({ enterForNewline: false }, preferences).enterForNewline).toBe('adaptive');
  expect(sanitize({ enterForNewline: 'send' }, preferences).enterForNewline).toBe('send');
});

test('normalizes a legacy separator and keeps multiple separators', () => {
  expect(
    sanitize(
      { composerButtonOrder: ['gif', 'separator', 'sticker', 'emoticon', 'persona', 'format'] },
      preferences
    ).composerButtonOrder
  ).toEqual(['gif', 'separator:0', 'sticker', 'emoticon', 'persona', 'format']);

  expect(
    sanitize(
      {
        composerButtonOrder: [
          'gif',
          'separator:0',
          'sticker',
          'separator:1',
          'emoticon',
          'persona',
          'format',
        ],
      },
      preferences
    ).composerButtonOrder
  ).toEqual(['gif', 'separator:0', 'sticker', 'separator:1', 'emoticon', 'persona', 'format']);
});
