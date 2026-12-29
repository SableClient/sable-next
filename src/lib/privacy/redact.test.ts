import { afterEach, expect, test } from 'vitest';

import { setPreference } from '#lib/settings/preferences.svelte.js';
import { redact } from './redact.js';

afterEach(() => {
  setPreference('streamerMode', false);
  setPreference('streamerHidePersonalInfo', true);
});

test('leaves values alone while streamer mode is off', () => {
  expect(redact('@ada:example.org')).toBe('@ada:example.org');
});

test.each([
  ['@ada:example.org', '@••••••••'],
  ['#room:example.org', '#••••••••'],
  ['!abc:example.org', '!••••••••'],
  ['ada@example.org', '••••••••'],
  ['ABCDEFGHIJ', '••••••••'],
])('masks %s', (value, masked) => {
  setPreference('streamerMode', true);
  expect(redact(value)).toBe(masked);
});

test('leaves values alone when personal information is not hidden', () => {
  setPreference('streamerMode', true);
  setPreference('streamerHidePersonalInfo', false);
  expect(redact('@ada:example.org')).toBe('@ada:example.org');
});
