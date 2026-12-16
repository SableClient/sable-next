// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { expect, test, vi } from 'vitest';

import BottomSheet from './BottomSheet.svelte';

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));

function touch(target: Element, type: string, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', {
    value: { length: 1, item: () => ({ clientX: 0, clientY }) },
  });
  target.dispatchEvent(event);
  return event;
}

async function swipeDownIn(scrollTop: number): Promise<boolean> {
  render(BottomSheet, {
    open: true,
    label: 'Sheet',
    closeLabel: 'Close',
    children: createRawSnippet(() => ({
      render: () =>
        '<ul style="display: flex; flex-direction: row; flex-wrap: wrap-reverse; overflow-y: auto"><li>Item</li></ul>',
    })),
  });
  const item = await screen.findByText('Item');
  const list = item.parentElement as HTMLElement;
  Object.defineProperty(list, 'scrollHeight', { value: 400 });
  Object.defineProperty(list, 'clientHeight', { value: 100 });
  Object.defineProperty(list, 'scrollTop', { value: scrollTop });
  await tick();

  touch(item, 'touchstart', 100);
  return touch(item, 'touchmove', 150).defaultPrevented;
}

test('leaves a downward swipe to a wrap-reverse list resting at its end', async () => {
  expect(await swipeDownIn(0)).toBe(false);
});

test('claims a downward swipe once a wrap-reverse list is scrolled to its top', async () => {
  expect(await swipeDownIn(-300)).toBe(true);
});

async function renderExpandable(expandable: boolean) {
  const onOpenChange = vi.fn();
  render(BottomSheet, {
    open: true,
    label: 'Sheet',
    closeLabel: 'Close',
    expandable,
    onOpenChange,
    children: createRawSnippet(() => ({ render: () => '<p>Body</p>' })),
  });
  const body = await screen.findByText('Body');
  const content = body.closest('.dialog-content') as HTMLElement;
  async function swipe(from: number, to: number): Promise<void> {
    touch(body, 'touchstart', from);
    touch(body, 'touchmove', to);
    touch(body, 'touchend', to);
    await tick();
  }
  return { content, onOpenChange, swipe };
}

test('expands on an upward swipe and collapses before dismissing', async () => {
  const { content, onOpenChange, swipe } = await renderExpandable(true);
  expect(content.style.height).toBe('');

  await swipe(200, 100);
  expect(content.style.height).not.toBe('');

  await swipe(100, 200);
  expect(content.style.height).toBe('');
  expect(onOpenChange).not.toHaveBeenCalled();

  await swipe(100, 200);
  await vi.waitFor(() => {
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

test('ignores an upward swipe when not expandable', async () => {
  const { content, swipe } = await renderExpandable(false);
  await swipe(200, 100);
  expect(content.style.height).toBe('');
});

test.each([
  { where: 'content', markup: '<span>Map</span>', moved: 'translateY(100px)' },
  {
    where: 'content that opts out',
    markup: '<div data-sheet-no-drag><span>Map</span></div>',
    moved: 'translateY(0px)',
  },
])('a mouse drag on $where moves the sheet to $moved', async ({ markup, moved }) => {
  render(BottomSheet, {
    open: true,
    label: 'Sheet',
    closeLabel: 'Close',
    children: createRawSnippet(() => ({ render: () => `<div>${markup}</div>` })),
  });
  const map = await screen.findByText('Map');
  const content = map.closest('.dialog-content') as HTMLElement;
  const pointer = (type: string, clientY: number) =>
    map.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', clientY })
    );

  pointer('pointerdown', 100);
  pointer('pointermove', 200);
  await tick();

  expect(content.style.transform).toBe(moved);
});
