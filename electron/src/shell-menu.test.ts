import { expect, test } from 'vitest';
import { parseShellMenu } from './shell-menu';

test('accepts settings, search and account entries', () => {
  const entries = [
    { kind: 'settings', label: 'Open settings' },
    { kind: 'search', label: 'Jump to room' },
    { kind: 'account', accountId: 'a1', label: 'Switch to @a:b' },
  ];
  expect(parseShellMenu(entries)).toEqual(entries);
});

test('rejects malformed menus', () => {
  expect(parseShellMenu('settings')).toBeNull();
  expect(parseShellMenu([{ kind: 'settings', label: '' }])).toBeNull();
  expect(parseShellMenu([{ kind: 'quit', label: 'Quit' }])).toBeNull();
  expect(parseShellMenu([{ kind: 'account', label: 'Switch' }])).toBeNull();
  expect(parseShellMenu([null])).toBeNull();
  expect(
    parseShellMenu(Array.from({ length: 9 }, () => ({ kind: 'search', label: 'x' })))
  ).toBeNull();
});
