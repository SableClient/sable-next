import { expect, test } from 'vitest';

import { clampPan, panTowards } from './pan-clamp.js';

test('allows panning up to half the overflow on each axis', () => {
  const result = clampPan(
    { x: 1000, y: -1000 },
    { width: 800, height: 600 },
    { width: 1600, height: 900 }
  );
  expect(result).toEqual({ x: 400, y: -150 });
});

test('keeps the point under the pointer fixed while zooming', () => {
  const frame = { x: 100, y: 50, width: 800, height: 600 };
  const pan = panTowards({ x: 0, y: 0 }, frame, { x: 300, y: 150 }, 1, 2);
  expect(pan).toEqual({ x: 200, y: 200 });
});
