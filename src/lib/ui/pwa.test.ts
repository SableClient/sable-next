import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { setPWAThemeColor } from './pwa.svelte.js';

function themeColorMetas(): HTMLMetaElement[] {
  return Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
}

beforeEach(() => {
  document.head.innerHTML = `
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f4f4f5" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#24232c" />
  `;
  document.body.style.setProperty('--bg-container', '#abcdef');
});

afterEach(() => {
  setPWAThemeColor(false);
  document.body.style.removeProperty('--bg-container');
});

test('WCO sets both theme-color metas to the title bar background', () => {
  setPWAThemeColor(true);

  expect(themeColorMetas().map((meta) => meta.content)).toEqual(['#abcdef', '#abcdef']);
});

test('leaving WCO restores the colors declared in app.html', () => {
  setPWAThemeColor(true);
  setPWAThemeColor(false);

  expect(themeColorMetas().map((meta) => meta.content)).toEqual(['#f4f4f5', '#24232c']);
});

test('theme changes keep the override in sync while WCO is active', async () => {
  setPWAThemeColor(true);
  document.body.style.setProperty('--bg-container', '#010203');

  await vi.waitFor(() => {
    expect(themeColorMetas()[0]?.content).toBe('#010203');
  });
  expect(themeColorMetas()[1]?.content).toBe('#010203');
});
