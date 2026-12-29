import { expect, test } from 'vitest';

import { OpenMessageMenu } from './message-menu-open.svelte.js';

test('a row closing its own menu does not close the row that now holds it', () => {
  const openMessageMenu = new OpenMessageMenu();
  openMessageMenu.set('first', true);
  openMessageMenu.set('second', true);

  openMessageMenu.set('first', false);

  expect(openMessageMenu.isOpen('second')).toBe(true);
});
