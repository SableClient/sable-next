import { expect, test } from 'vitest';

import { SHORTCUTS, shortcutsConflicts } from './shortcuts';

test('no two shortcuts share a binding on windows/linux', () => {
  expect(shortcutsConflicts(false)).toEqual([]);
});

test('no two shortcuts share a binding on mac', () => {
  expect(shortcutsConflicts(true)).toEqual([]);
});

test('no shortcut uses mod+h, which hides the app on macOS', () => {
  expect(SHORTCUTS.filter((shortcut) => shortcut.binding === 'mod+h')).toEqual([]);
});
