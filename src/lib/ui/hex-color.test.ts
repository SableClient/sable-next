import { expect, test } from 'vitest';

import { isHexColor } from './hex-color';

test('only three or six digit hex colours are valid', () => {
  expect(isHexColor('#abc')).toBe(true);
  expect(isHexColor('#A1B2C3')).toBe(true);
  expect(isHexColor('#abcd')).toBe(false);
  expect(isHexColor('abc')).toBe(false);
  expect(isHexColor(3)).toBe(false);
});
