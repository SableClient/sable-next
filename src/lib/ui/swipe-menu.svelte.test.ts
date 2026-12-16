import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { guardTouchClicks } from './trailing-click.js';
import { DWELL_MS, SwipeMenu, swipeThreshold } from './swipe-menu.svelte.js';

vi.mock('#lib/platform/haptics.js', () => ({ hapticFeedback: vi.fn() }));

const HEIGHT = 40;
const PAST = swipeThreshold(HEIGHT) + 10;

let trigger: HTMLElement;
let root: HTMLElement;
let item: HTMLElement;
let under: Element[];

beforeEach(() => {
  vi.useFakeTimers();
  trigger = document.createElement('button');
  Object.defineProperty(trigger, 'clientHeight', { value: HEIGHT, configurable: true });
  root = document.createElement('div');
  item = document.createElement('button');
  item.dataset.swipeItem = 'photos';
  root.append(item);
  document.body.append(trigger, root);
  under = [];
  document.elementsFromPoint = () => under;
});

afterEach(() => {
  vi.useRealTimers();
  trigger.remove();
  root.remove();
});

function fire(type: string, y = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: 0, clientY: y }];
  Object.defineProperty(event, 'touches', { value: touches });
  trigger.dispatchEvent(event);
  return event;
}

async function harness(enabled = true, onChoose = vi.fn()) {
  const onOpen = vi.fn();
  const menu = new SwipeMenu({ enabled: () => enabled, onOpen, onChoose });
  menu.attach(trigger);
  menu.register(root);
  await Promise.resolve();
  return { menu, onOpen, onChoose };
}

test('holding the trigger opens the menu once', async () => {
  const { menu, onOpen } = await harness();

  fire('touchstart');
  vi.advanceTimersByTime(DWELL_MS);

  expect(menu.open).toBe(true);
  expect(onOpen).toHaveBeenCalledOnce();
});

test('a swipe up past the threshold opens the menu without a second open from the dwell timer', async () => {
  const { menu, onOpen } = await harness();

  fire('touchstart');
  fire('touchmove', -PAST);
  vi.advanceTimersByTime(DWELL_MS);

  expect(menu.open).toBe(true);
  expect(onOpen).toHaveBeenCalledOnce();
});

test('releasing over an item chooses it and closes the menu', async () => {
  const { menu, onChoose } = await harness();

  fire('touchstart');
  fire('touchmove', -PAST);
  under = [item];
  fire('touchmove', -PAST - 20);
  expect(menu.hovered).toBe('photos');

  fire('touchend');

  expect(onChoose).toHaveBeenCalledExactlyOnceWith('photos');
  expect(menu.open).toBe(false);
});

test('releasing away from every item closes the menu without choosing', async () => {
  const { menu, onChoose } = await harness();

  fire('touchstart');
  fire('touchmove', -PAST);
  fire('touchend');

  expect(onChoose).not.toHaveBeenCalled();
  expect(menu.open).toBe(false);
});

test('releasing a hold without moving leaves the menu open for taps', async () => {
  const { menu, onChoose } = await harness();

  fire('touchstart');
  vi.advanceTimersByTime(DWELL_MS);
  fire('touchend');

  expect(menu.open).toBe(true);
  expect(onChoose).not.toHaveBeenCalled();
});

test('items outside the registered menu are ignored', async () => {
  const { menu } = await harness();
  const stray = document.createElement('button');
  stray.dataset.swipeItem = 'stray';
  under = [stray];

  fire('touchstart');
  fire('touchmove', -PAST);

  expect(menu.hovered).toBeNull();
});

test('a quick tap does not open the menu', async () => {
  const { menu, onOpen } = await harness();

  fire('touchstart');
  fire('touchend');
  vi.advanceTimersByTime(DWELL_MS);

  expect(menu.open).toBe(false);
  expect(onOpen).not.toHaveBeenCalled();
});

test('a disabled trigger never opens', async () => {
  const { menu } = await harness(false);

  fire('touchstart');
  fire('touchmove', -PAST);
  vi.advanceTimersByTime(DWELL_MS);

  expect(menu.open).toBe(false);
});

test('an item chosen on release can click a file input', async () => {
  const stopGuard = guardTouchClicks();
  const input = document.createElement('input');
  document.body.append(input);
  const clicks: MouseEvent[] = [];
  input.addEventListener('click', (event) => clicks.push(event));
  await harness(
    true,
    vi.fn(() => {
      input.click();
    })
  );

  const down = new MouseEvent('pointerdown', { bubbles: true });
  Object.defineProperty(down, 'pointerType', { value: 'touch' });
  trigger.dispatchEvent(down);
  fire('touchstart');
  fire('touchmove', -PAST);
  under = [item];
  fire('touchmove', -PAST - 20);
  fire('touchend');

  expect(clicks).toHaveLength(1);
  expect(clicks[0].defaultPrevented).toBe(false);
  stopGuard();
  input.remove();
});
