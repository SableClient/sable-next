import { setCurrentLanguage } from '#lib/language.svelte.js';
import { hapticFeedback } from '#lib/platform/haptics.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { longThreshold, shortThreshold, type SwipeSlots } from './message-swipe';
import { MessageSwipe } from './message-swipe.svelte.js';
import { onTestFinished } from 'vitest';

vi.mock('#lib/platform/haptics.js', () => ({ hapticFeedback: vi.fn() }));

const WIDTH = 800;
const PAST_SHORT = shortThreshold(WIDTH) + 10;
const PAST_LONG = longThreshold(WIDTH, true) + 10;

let node: HTMLElement;

beforeEach(() => {
  vi.mocked(hapticFeedback).mockClear();
  node = document.createElement('div');
  Object.defineProperty(node, 'clientWidth', { value: WIDTH, configurable: true });
  document.body.append(node);
});

afterEach(() => {
  setCurrentLanguage('en', 'ltr');
});

function fire(type: string, x: number, y = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }];
  Object.defineProperty(event, 'touches', { value: touches });
  node.dispatchEvent(event);
  return event;
}

async function harness(overrides: { enabled?: boolean; long?: boolean; end?: SwipeSlots } = {}) {
  const onSwipe = vi.fn();
  const swipe = new MessageSwipe({
    enabled: () => overrides.enabled ?? true,
    slots: (side) =>
      side === 'start'
        ? { short: true, long: overrides.long ?? false }
        : (overrides.end ?? { short: false, long: false }),
    onSwipe,
  });
  const detach = swipe.attach(node);
  await Promise.resolve();

  return { swipe, onSwipe, detach };
}

test('a leftward drag past the threshold runs the short action on release', async () => {
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0);
  const moved = fire('touchmove', -PAST_SHORT);

  expect(moved.defaultPrevented).toBe(true);
  expect(swipe.action).toBe('short');
  expect(swipe.offset).toBeGreaterThan(0);
  expect(swipe.dragging).toBe(true);

  fire('touchend', 0);

  expect(onSwipe).toHaveBeenCalledExactlyOnceWith('start', 'short');
  expect(swipe.offset).toBe(0);
  expect(swipe.action).toBe('none');
});

test('a drag that stops short of the threshold does nothing', async () => {
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0);
  fire('touchmove', -12);
  fire('touchend', 0);

  expect(onSwipe).not.toHaveBeenCalled();
  expect(swipe.offset).toBe(0);
});

test('a rightward drag with no end action is left to the nav drawer', async () => {
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0);
  const moved = fire('touchmove', PAST_SHORT);

  expect(swipe.offset).toBe(0);
  expect(swipe.action).toBe('none');
  expect(moved.defaultPrevented).toBe(false);

  fire('touchend', 0);
  expect(onSwipe).not.toHaveBeenCalled();
});

test('a drag that started rightward stays with the nav drawer when it turns back left', async () => {
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0);
  fire('touchmove', 20);
  const back = fire('touchmove', -PAST_SHORT);

  expect(swipe.offset).toBe(0);
  expect(swipe.action).toBe('none');
  expect(back.defaultPrevented).toBe(false);

  fire('touchend', 0);
  expect(onSwipe).not.toHaveBeenCalled();
  expect(hapticFeedback).not.toHaveBeenCalled();
});

test('a vertical drag never swipes, even if it later turns sideways', async () => {
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0, 0);
  fire('touchmove', -2, -40);
  fire('touchmove', -PAST_SHORT, -40);

  expect(swipe.offset).toBe(0);

  fire('touchend', 0);
  expect(onSwipe).not.toHaveBeenCalled();
});

test('a cancelled gesture commits nothing', async () => {
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0);
  fire('touchmove', -PAST_SHORT);
  fire('touchcancel', 0);

  expect(onSwipe).not.toHaveBeenCalled();
  expect(swipe.offset).toBe(0);
});

test('a deep drag runs the long action, but only where one exists', async () => {
  const withLong = await harness({ long: true });

  fire('touchstart', 0);
  fire('touchmove', -PAST_LONG);
  expect(withLong.swipe.action).toBe('long');
  fire('touchend', 0);

  expect(withLong.onSwipe).toHaveBeenCalledExactlyOnceWith('start', 'long');
  withLong.detach();

  const shortOnly = await harness({ long: false });

  fire('touchstart', 0);
  fire('touchmove', -PAST_LONG);
  fire('touchend', 0);

  expect(shortOnly.onSwipe).toHaveBeenCalledExactlyOnceWith('start', 'short');
});

test('a message with no swipe action never moves', async () => {
  const { swipe, onSwipe } = await harness({ enabled: false });

  fire('touchstart', 0);
  fire('touchmove', -PAST_SHORT);
  fire('touchend', 0);

  expect(swipe.offset).toBe(0);
  expect(onSwipe).not.toHaveBeenCalled();
});

test('a gesture starting in a scrollable code block does not swipe', async () => {
  const { swipe, onSwipe } = await harness();
  const code = document.createElement('pre');
  code.style.overflowX = 'auto';
  Object.defineProperty(code, 'scrollWidth', { value: 900, configurable: true });
  Object.defineProperty(code, 'clientWidth', { value: 300, configurable: true });
  node.append(code);

  const start = new Event('touchstart', { bubbles: true });
  Object.defineProperty(start, 'touches', { value: [{ clientX: 0, clientY: 0 }] });
  code.dispatchEvent(start);
  fire('touchmove', -PAST_SHORT);
  fire('touchend', 0);

  expect(swipe.offset).toBe(0);
  expect(onSwipe).not.toHaveBeenCalled();
});

test('a gesture starting on a clipped media box still swipes', async () => {
  const { swipe, onSwipe } = await harness();
  const media = document.createElement('button');
  media.style.overflow = 'hidden';
  Object.defineProperty(media, 'scrollWidth', { value: 321, configurable: true });
  Object.defineProperty(media, 'clientWidth', { value: 320, configurable: true });
  node.append(media);

  const start = new Event('touchstart', { bubbles: true });
  Object.defineProperty(start, 'touches', { value: [{ clientX: 0, clientY: 0 }] });
  media.dispatchEvent(start);
  fire('touchmove', -PAST_SHORT);
  fire('touchend', 0);

  expect(swipe.offset).toBe(0);
  expect(onSwipe).toHaveBeenCalledExactlyOnceWith('start', 'short');
});

test('detaching stops the gesture from firing', async () => {
  const { onSwipe, detach } = await harness();

  detach();
  fire('touchstart', 0);
  fire('touchmove', -PAST_SHORT);
  fire('touchend', 0);

  expect(onSwipe).not.toHaveBeenCalled();
});

test('feedback fires only when an action threshold changes, not on movement or release', async () => {
  await harness({ long: true });
  fire('touchstart', 0);
  fire('touchmove', -12);
  expect(hapticFeedback).not.toHaveBeenCalled();
  fire('touchmove', -PAST_SHORT);
  fire('touchmove', -PAST_SHORT - 5);
  expect(hapticFeedback).toHaveBeenCalledExactlyOnceWith('light');
  fire('touchmove', -PAST_LONG);
  expect(hapticFeedback).toHaveBeenLastCalledWith('medium');
  fire('touchend', 0);
  expect(hapticFeedback).toHaveBeenCalledTimes(2);
});

test('right-to-left layouts run the start action on a rightward drag and leave leftward to the nav drawer', async () => {
  setCurrentLanguage('ar', 'rtl');
  const { swipe, onSwipe } = await harness();

  fire('touchstart', 0);
  const toDrawer = fire('touchmove', -PAST_SHORT);
  expect(toDrawer.defaultPrevented).toBe(false);
  expect(swipe.offset).toBe(0);
  fire('touchend', 0);
  expect(onSwipe).not.toHaveBeenCalled();

  fire('touchstart', 0);
  const toReply = fire('touchmove', PAST_SHORT);
  expect(toReply.defaultPrevented).toBe(true);
  expect(swipe.action).toBe('short');
  expect(swipe.offset).toBeGreaterThan(0);
  fire('touchend', 0);
  expect(onSwipe).toHaveBeenCalledExactlyOnceWith('start', 'short');
});

test('a rightward drag runs the end action and keeps the touch from the panels above', async () => {
  const { swipe, onSwipe } = await harness({ end: { short: true, long: true } });
  const parent = vi.fn();
  document.body.addEventListener('touchmove', parent);
  onTestFinished(() => {
    document.body.removeEventListener('touchmove', parent);
  });

  fire('touchstart', 200);
  const moved = fire('touchmove', 200 + PAST_SHORT);

  expect(moved.defaultPrevented).toBe(true);
  expect(parent).not.toHaveBeenCalled();
  expect(swipe.side).toBe('end');
  expect(swipe.action).toBe('short');
  expect(swipe.offset).toBeLessThan(0);

  fire('touchmove', 200 + PAST_LONG);
  expect(swipe.action).toBe('long');
  fire('touchend', 0);

  expect(onSwipe).toHaveBeenCalledExactlyOnceWith('end', 'long');
});

test('a rightward drag from the screen edge is left to the nav drawer', async () => {
  const { swipe, onSwipe } = await harness({ end: { short: true, long: false } });

  fire('touchstart', 5);
  const moved = fire('touchmove', 5 + PAST_SHORT);
  fire('touchend', 0);

  expect(moved.defaultPrevented).toBe(false);
  expect(swipe.offset).toBe(0);
  expect(onSwipe).not.toHaveBeenCalled();
});
