import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';

import { OpenMessageMenu } from './message-menu-open.svelte.js';
import MessageContextMenu from './MessageContextMenu.svelte';

const noop = (): void => {};

afterEach(() => {
  document.body.style.fontFamily = '';
});

test('long labels in a monospace font keep every icon inside the menu', async () => {
  document.body.style.fontFamily = 'monospace';
  const menu = new OpenMessageMenu();
  menu.open('row', { x: 20, y: 20 }, () => ({
    onReply: noop,
    onOpenThread: noop,
    onEdit: noop,
    onReproxy: noop,
    onCopyText: noop,
    onCopyLink: noop,
    onPin: noop,
    onBookmark: noop,
    onViewSource: noop,
    onDelete: noop,
  }));
  await render(MessageContextMenu, { menu });

  await expect.poll(() => document.querySelectorAll('.message-menu .menu-item').length).toBe(10);
  const scroller = document.querySelector<HTMLElement>('.message-menu .menu-scroll-content');
  if (!scroller) throw new Error('menu is not rendered');
  const edge = scroller.getBoundingClientRect().right;
  for (const icon of document.querySelectorAll('.message-menu .menu-item > svg')) {
    expect(icon.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
  }
  expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth);
});
