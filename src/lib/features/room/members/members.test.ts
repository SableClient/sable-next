import { expect, test } from 'vitest';

import { senderDisplayColors, stripReplyFallback } from './members.js';

import type { PerMessageProfileView, ProfileView } from '#src/generated/protocol';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { nameColorOnDark, nameColorOnLight } from '#lib/ui/primitives/readable-color.js';

const persona = (overrides: Partial<PerMessageProfileView>): PerMessageProfileView =>
  ({
    display_name: null,
    avatar_url: null,
    color_on_light: null,
    color_on_dark: null,
    has_fallback: false,
    ...overrides,
  }) as PerMessageProfileView;

test('hiding profile colours lets the role colour show, except on your own name', () => {
  const profile = {
    name_color_light: '#2f5a1f',
    name_color_dark: '#9fd07c',
  } as ProfileView;
  try {
    setPreference('renderProfileColors', false);
    expect(senderDisplayColors('@bob:example.org', profile, null, false, null, '#0088ff')).toEqual(
      expect.objectContaining({
        nameColorLight: nameColorOnLight('#0088ff'),
        nameColorDark: nameColorOnDark('#0088ff'),
      })
    );
    expect(senderDisplayColors('@me:example.org', profile, null, true, null, '#0088ff')).toEqual(
      expect.objectContaining({ nameColorLight: '#2f5a1f', nameColorDark: '#9fd07c' })
    );

    setPreference('renderProfileColors', true);
    expect(senderDisplayColors('@bob:example.org', profile, null, false, null, '#0088ff')).toEqual(
      expect.objectContaining({ nameColorLight: '#2f5a1f', nameColorDark: '#9fd07c' })
    );
  } finally {
    setPreference('renderProfileColors', true);
  }
});

test('a reply fallback is stripped by display name in either form', () => {
  const kris = persona({ display_name: 'Kris' });

  expect(stripReplyFallback('Kris: hello', kris)).toBe('hello');
  expect(stripReplyFallback('<Kris> hello', kris)).toBe('hello');
  expect(stripReplyFallback('hello', kris)).toBe('hello');
});

test('a fallback-bearing persona strips up to the first separator', () => {
  const anon = persona({ has_fallback: true });

  expect(stripReplyFallback('someone: hello', anon)).toBe('hello');
  expect(stripReplyFallback('no separator here', anon)).toBe('no separator here');
});
