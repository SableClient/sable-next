// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

import ComposerButtons from './ComposerButtons.svelte';

afterEach(() => {
  setPreference('personaPicker', true);
});

test('toggles the profile picker button with the other composer buttons', async () => {
  const user = userEvent.setup();
  render(ComposerButtons);

  const chip = screen.getByRole('button', { name: 'personas.picker' });
  expect(chip.getAttribute('aria-pressed')).toBe('true');

  await user.click(chip);

  expect(preferences.personaPicker).toBe(false);
});
