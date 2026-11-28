// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

const system = vi.hoisted(() => ({ hour12: true, firstDay: 1 }));
vi.mock('#lib/platform/system-time-format.svelte.js', () => ({ systemTimeFormat: () => system }));

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

async function loadWith(stored: Record<string, unknown>) {
  localStorage.setItem('sable-preferences', JSON.stringify(stored));
  const { preferences } = await import('./preferences.svelte.js');
  return preferences;
}

test('carries the old text size preset over as the page size', async () => {
  const preferences = await loadWith({ fontScale: 'large' });

  expect(preferences.pageZoom).toBe(1.125);
  expect(preferences.textScale).toBe(1);
});

test('prefers a stored page size over the old preset', async () => {
  const preferences = await loadWith({ fontScale: 'huge', pageZoom: 0.9 });

  expect(preferences.pageZoom).toBe(0.9);
});

test('clamps a page size outside its range', async () => {
  const preferences = await loadWith({ pageZoom: 4, textScale: 0.1 });

  expect(preferences.pageZoom).toBe(1.5);
  expect(preferences.textScale).toBe(0.75);
});

test('an unset clock and week start follow the system', async () => {
  const preferences = await loadWith({ theme: 'dark' });

  expect(preferences.clockFormat).toBe('system');
  expect(preferences.weekStartDay).toBe('system');
});

test('carries a clock and week start chosen in an older build over to the new settings', async () => {
  const preferences = await loadWith({ hour24Clock: true, weekStart: 'monday' });

  expect(preferences.clockFormat).toBe('24');
  expect(preferences.weekStartDay).toBe('monday');
});

test('the old clock toggle switched off followed the locale, so it becomes System', async () => {
  const preferences = await loadWith({ hour24Clock: false });

  expect(preferences.clockFormat).toBe('system');
});

test('a stored new setting wins over the old one', async () => {
  const preferences = await loadWith({ hour24Clock: true, clockFormat: '12' });

  expect(preferences.clockFormat).toBe('12');
});

test('keeps the old keys and mirrors new choices into them for older builds', async () => {
  await loadWith({ hour24Clock: true, weekStart: 'monday' });
  const { setPreference } = await import('./preferences.svelte.js');
  const stored = () => JSON.parse(localStorage.getItem('sable-preferences') ?? '{}') as object;

  setPreference('theme', 'dark');
  expect(stored()).toMatchObject({
    clockFormat: '24',
    hour24Clock: true,
    weekStartDay: 'monday',
    weekStart: 'monday',
  });

  setPreference('clockFormat', '12');
  setPreference('weekStartDay', 'saturday');
  expect(stored()).toMatchObject({ hour24Clock: false, weekStart: 'saturday' });

  setPreference('clockFormat', '24');
  setPreference('weekStartDay', 'system');
  expect(stored()).toMatchObject({ hour24Clock: true, weekStart: 'monday' });

  system.firstDay = 5;
  setPreference('weekStartDay', 'sunday');
  setPreference('weekStartDay', 'system');
  expect(stored()).toMatchObject({ weekStart: 'sunday' });
  system.firstDay = 1;
});
