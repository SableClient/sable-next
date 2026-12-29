import { describe, expect, test } from 'vitest';

import {
  bindingFromEvent,
  findShortcutConflicts,
  isEditableTarget,
  isDialogOpen,
  matchesBinding,
  parseBinding,
  toProseMirrorKey,
} from './binding';

function event(overrides: Partial<Parameters<typeof matchesBinding>[1]> = {}) {
  return {
    key: 'a',
    code: 'KeyA',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

test('parses combined modifiers', () => {
  expect(parseBinding('mod+shift+n')).toEqual({
    key: 'n',
    mod: true,
    ctrl: false,
    meta: false,
    alt: false,
    shift: true,
  });
});

test('mod matches ctrl on non-mac platforms', () => {
  expect(matchesBinding('mod+k', event({ key: 'k', ctrlKey: true }), false)).toBe(true);
  expect(matchesBinding('mod+k', event({ key: 'k', metaKey: true }), false)).toBe(false);
});

test('mod matches meta on mac', () => {
  expect(matchesBinding('mod+k', event({ key: 'k', metaKey: true }), true)).toBe(true);
  expect(matchesBinding('mod+k', event({ key: 'k', ctrlKey: true }), true)).toBe(false);
});

test('an unrelated modifier held down blocks the match', () => {
  expect(matchesBinding('mod+k', event({ key: 'k', ctrlKey: true, altKey: true }), false)).toBe(
    false
  );
});

test('a shifted letter binding does not match the unshifted key', () => {
  expect(matchesBinding('mod+shift+v', event({ key: 'v', ctrlKey: true }), false)).toBe(false);
  expect(
    matchesBinding('mod+shift+v', event({ key: 'V', ctrlKey: true, shiftKey: true }), false)
  ).toBe(true);
});

test('a named key binding requires an exact shiftKey match', () => {
  expect(matchesBinding('alt+shift+down', event({ key: 'ArrowDown', altKey: true }), false)).toBe(
    false
  );
  expect(
    matchesBinding(
      'alt+shift+down',
      event({ key: 'ArrowDown', altKey: true, shiftKey: true }),
      false
    )
  ).toBe(true);
});

test('a contenteditable div is editable', () => {
  const div = document.createElement('div');
  div.contentEditable = 'true';
  document.body.append(div);
  expect(isEditableTarget(div)).toBe(true);
  div.remove();
});

test('an overlay that only carries the dialog role is detected', () => {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  expect(isDialogOpen(document)).toBe(true);
  dialog.remove();
});

test('mod resolves to the platform modifier before comparing', () => {
  const conflicts = findShortcutConflicts(
    [
      { id: 'a', binding: 'mod+k' },
      { id: 'b', binding: 'ctrl+k' },
    ],
    false
  );

  expect(conflicts).toHaveLength(1);
});

test('turns an event into a binding the parser round-trips', () => {
  expect(bindingFromEvent(event({ key: 'K', ctrlKey: true, shiftKey: true }), false)).toBe(
    'mod+shift+k'
  );
  expect(bindingFromEvent(event({ key: 'K', metaKey: true }), true)).toBe('mod+k');
  expect(
    matchesBinding('mod+shift+k', event({ key: 'k', ctrlKey: true, shiftKey: true }), false)
  ).toBe(true);
});

test('keeps a mac control press distinct from the command modifier', () => {
  expect(bindingFromEvent(event({ key: 'p', ctrlKey: true }), true)).toBe('ctrl+p');
});

test('keeps numpad keys apart from their main-row twins', () => {
  const numpadDot = event({ key: '.', code: 'NumpadDecimal' });
  expect(bindingFromEvent(numpadDot, false)).toBe('numdec');
  expect(matchesBinding('numdec', numpadDot, false)).toBe(true);
  expect(matchesBinding('.', numpadDot, false)).toBe(false);
  expect(matchesBinding('numdec', event({ key: '.', code: 'Period' }), false)).toBe(false);
});

describe('toProseMirrorKey', () => {
  test.each([
    ['mod+b', 'Mod-b'],
    ['mod+shift+8', 'Mod-Shift-8'],
    ['alt+up', 'Alt-ArrowUp'],
    ['ctrl+shift+escape', 'Ctrl-Shift-Escape'],
    ['mod+space', 'Mod-Space'],
  ])('%s -> %s', (binding, expected) => {
    expect(toProseMirrorKey(binding)).toBe(expected);
  });
});

test('Option on macOS still matches and records the letter it was pressed with', () => {
  const optionM = event({ key: 'µ', code: 'KeyM', altKey: true });
  const optionN = event({ key: 'Dead', code: 'KeyN', altKey: true });
  const optionShiftC = event({ key: 'Ç', code: 'KeyC', altKey: true, shiftKey: true });
  expect(matchesBinding('alt+m', optionM, true)).toBe(true);
  expect(matchesBinding('alt+n', optionN, true)).toBe(true);
  expect(matchesBinding('alt+shift+c', optionShiftC, true)).toBe(true);
  expect(bindingFromEvent(optionM, true)).toBe('alt+m');
});

test('Alt keeps the letter the layout types when it differs from the physical key', () => {
  const azertyA = event({ key: 'a', code: 'KeyQ', altKey: true });
  expect(matchesBinding('alt+a', azertyA, false)).toBe(true);
  expect(matchesBinding('alt+q', azertyA, false)).toBe(false);
});
