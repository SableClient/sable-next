// @vitest-environment happy-dom

import { expect, test } from 'vitest';

import {
  MAX_THEME_FILE_BYTES,
  parseThemeFile,
  safeRadius,
  safeSwatch,
  themeRadius,
  themeSwatches,
} from './theme-file';

test('reads a theme header for its name and kind', () => {
  const parsed = parseThemeFile('/*\n@sable-theme\nname: Night\nkind: dark\n*/', 'fallback');

  expect(parsed).toMatchObject({ kind: 'theme', theme: { name: 'Night', kind: 'dark' } });
});

test('refuses a file without a header or over the size limit', () => {
  expect(parseThemeFile('.x {}', 'plain')).toBe('header');
  expect(parseThemeFile('/* @sable-theme */'.padEnd(MAX_THEME_FILE_BYTES + 1), 'big')).toBe('size');
});

test.each([
  'url(https://example.org/pixel.png)',
  'var(--bg-container)',
  'env(safe-area-inset-top)',
  'image-set("x.png" 1x)',
  `#${'0'.repeat(80)}`,
])('a swatch that could reach outside the preview is refused: %s', (value) => {
  expect(safeSwatch(value)).toBe(false);
  expect(themeSwatches(`.x { --sable-bg-container: ${value}; }`)).toEqual([]);
});

test('a declaration smuggled after a colour stops at the colour', () => {
  expect(safeSwatch('red; background: url(x)')).toBe(false);
  expect(themeSwatches('.x { --sable-bg-container: red; background: url(x); }')).toEqual(['red']);
});

test('a plain colour is a safe swatch', () => {
  expect(safeSwatch('#101018')).toBe(true);
  expect(safeSwatch('rgb(16 16 24)')).toBe(true);
});

test.each(['url(https://example.org/shape)', '0{ color: red}'])(
  'refuses an unsafe preview radius: %s',
  (value) => {
    expect(safeRadius(value)).toBe(false);
    expect(themeRadius(`.x { --radius: ${value}; }`)).toBeUndefined();
  }
);

test('a declaration smuggled after a radius stops at the radius', () => {
  expect(themeRadius('.x { --radius: 0; color: red; }')).toBe('0');
});
