import { describe, expect, test } from 'vitest';

import {
  linearLimit,
  longThreshold,
  shortThreshold,
  swipeAction,
  swipeOffset,
} from './message-swipe';

const WIDE = 800;

describe('swipeOffset', () => {
  test('resists past the limit and never exceeds it', () => {
    const limit = linearLimit(WIDE, false);
    const resisted = swipeOffset(limit + 60, WIDE, false);

    expect(resisted).toBeGreaterThan(limit);
    expect(resisted).toBeLessThan(limit + 45);
    expect(swipeOffset(10_000, WIDE, false)).toBeLessThanOrEqual(limit + 45);
  });

  test('a narrow row scales its thresholds down', () => {
    expect(linearLimit(200, false)).toBeLessThan(linearLimit(WIDE, false));
    expect(shortThreshold(100)).toBeLessThan(shortThreshold(WIDE));
  });
});

describe('swipeAction', () => {
  const both = { short: true, long: true };

  test('arms nothing until the short threshold', () => {
    expect(swipeAction(10, WIDE, both)).toBe('none');
    expect(swipeAction(shortThreshold(WIDE) + 1, WIDE, both)).toBe('short');
  });

  test('arms long only past the deeper threshold, and only when a long action exists', () => {
    const deep = longThreshold(WIDE, true) + 1;

    expect(swipeAction(deep, WIDE, both)).toBe('long');
    expect(swipeAction(deep, WIDE, { short: true, long: false })).toBe('short');
  });

  test('without a short action only the long threshold arms', () => {
    const slots = { short: false, long: true };

    expect(swipeAction(shortThreshold(WIDE) + 1, WIDE, slots)).toBe('none');
    expect(swipeAction(longThreshold(WIDE, true) + 1, WIDE, slots)).toBe('long');
  });
});
