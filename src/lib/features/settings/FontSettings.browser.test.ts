import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/platform/overlay-back.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  holdOverlayBack: () => {},
}));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import {
  applyCustomTheme,
  applyFontFamily,
  applyFontFamilyMono,
  applyQuickCss,
} from '#lib/settings/theme.js';
import FontSettings from './FontSettings.svelte';

afterEach(() => {
  setPreference('fontFamily', '');
  setPreference('fontFamilyMono', '');
  applyFontFamily('');
  applyFontFamilyMono('');
  applyCustomTheme(undefined);
  applyQuickCss('');
  localStorage.removeItem('sable-preferences');
});

test('desktop: keeps an existing custom font and its draft when switching modes', async () => {
  await page.viewport(1280, 900);
  setPreference('fontFamily', 'IBM Plex Mono');
  const screen = await render(FontSettings);
  const field = screen.getByRole('textbox', { name: 'Font name', exact: true });
  await expect.element(field).toHaveValue('IBM Plex Mono');

  await userEvent.clear(field);
  await expect.element(field).toBeVisible();
  await userEvent.fill(field, 'IBM Plex Mono');
  await userEvent.click(screen.getByRole('combobox', { name: 'Regular font', exact: true }));
  await userEvent.click(screen.getByRole('option', { name: 'System', exact: true }));
  await expect.poll(() => preferences.fontFamily).toBe('system-ui');
  expect(screen.getByRole('textbox').elements()).toHaveLength(0);

  await userEvent.click(screen.getByRole('combobox', { name: 'Regular font', exact: true }));
  await userEvent.click(screen.getByRole('option', { name: 'Custom', exact: true }));
  await expect.element(field).toHaveValue('IBM Plex Mono');
  await expect.poll(() => preferences.fontFamily).toBe('IBM Plex Mono');

  await userEvent.click(screen.getByRole('combobox', { name: 'Regular font', exact: true }));
  await userEvent.click(screen.getByRole('option', { name: 'Default', exact: true }));
  await expect.poll(() => preferences.fontFamily).toBe('');
});

test('font preferences beat theme declarations on body and restore the theme when cleared', () => {
  applyCustomTheme(
    'body { --font-family: "Theme Sans", sans-serif; --font-family-mono: "Theme Mono", monospace; font-family: "Theme Sans", sans-serif; }'
  );
  const regular = () => getComputedStyle(document.body).fontFamily;
  const code = document.createElement('code');
  code.style.fontFamily = 'var(--font-family-mono)';
  document.body.append(code);
  try {
    applyFontFamily('IBM Plex Mono');
    applyFontFamilyMono('ui-monospace');
    expect(regular()).toBe(
      '"IBM Plex Mono", "Nunito Variable", Twemoji_DISABLED, "Vazirmatn Variable", sans-serif'
    );
    expect(getComputedStyle(code).fontFamily).toBe(
      'ui-monospace, "Cascadia Code Variable", monospace'
    );
    applyFontFamily('system-ui');
    expect(regular()).toContain('system-ui');
    expect(regular()).not.toContain('IBM Plex Mono');
    applyFontFamily('');
    applyFontFamilyMono('');
    expect(regular()).toBe('"Theme Sans", sans-serif');
    expect(getComputedStyle(code).fontFamily).toBe('"Theme Mono", monospace');
    applyFontFamily('system-ui');
    applyQuickCss('body { font-family: serif !important; }');
    expect(regular()).toBe('serif');
  } finally {
    code.remove();
  }
});
