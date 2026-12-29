import { afterEach, expect, test } from 'vitest';

import { cycleRegion, focusRegion } from './focus-regions';
import { registerGlobalShortcuts } from './global-shortcuts';

afterEach(() => {
  document.body.replaceChildren();
});

function mount(html: string): void {
  document.body.innerHTML = html;
}

const LAYOUT = `
  <div role="tree" data-focus-region="spaces">
    <a href="#a" role="treeitem" tabindex="-1">A</a>
    <a href="#b" role="treeitem" tabindex="0">B</a>
  </div>
  <div role="tree" data-focus-region="rooms">
    <a href="#c" role="treeitem" tabindex="0" id="room">C</a>
  </div>
  <div role="log" tabindex="0" id="timeline"></div>
  <div data-focus-region="composer"><div contenteditable="true" id="composer"></div></div>
  <aside data-focus-region="panel"><button id="panel">Close</button></aside>
`;

test('focusRegion lands on the roving tab stop of a tree', () => {
  mount(LAYOUT);
  expect(focusRegion('spaces')).toBe(true);
  expect(document.activeElement?.textContent).toBe('B');
  expect(focusRegion('rooms')).toBe(true);
  expect(document.activeElement?.id).toBe('room');
});

test('cycleRegion walks the regions forward and wraps', () => {
  mount(LAYOUT);
  const seen: string[] = [];
  for (let i = 0; i < 6; i++) {
    cycleRegion(1);
    seen.push(document.activeElement?.id || document.activeElement?.textContent || '');
  }
  expect(seen).toEqual(['B', 'room', 'timeline', 'composer', 'panel', 'B']);
});

test('cycleRegion skips regions that are not rendered', () => {
  mount(LAYOUT.replace('<aside ', '<aside style="display:none" '));
  document.getElementById('composer')?.focus();
  cycleRegion(1);
  expect(document.activeElement?.textContent).toBe('B');
});

test.each([
  ['F6', {}, 'navigation.nextRegion'],
  ['F6', { shiftKey: true }, 'navigation.previousRegion'],
  ['c', { altKey: true, shiftKey: true }, 'navigation.focusComposer'],
  ['t', { altKey: true, shiftKey: true }, 'navigation.focusTimeline'],
  ['r', { altKey: true, shiftKey: true }, 'navigation.focusRoomList'],
  ['s', { altKey: true, shiftKey: true }, 'navigation.focusSpaces'],
] as const)('%s with %j fires %s from inside the composer', (key, init, id) => {
  const calls: string[] = [];
  const stop = registerGlobalShortcuts({ [id]: () => calls.push(id) });
  mount('<div contenteditable="true" id="e"></div>');
  document
    .getElementById('e')
    ?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  stop();
  expect(calls).toEqual([id]);
});
