import { afterEach, describe, expect, it } from 'vitest';

import {
  applyCustomTheme,
  applyCustomTweaks,
  applyFontFamily,
  applyFontFamilyMono,
  applyQuickCss,
} from './theme';

describe('applyCustomTweaks', () => {
  afterEach(() => {
    applyCustomTweaks([]);
    applyCustomTheme(undefined);
    applyQuickCss('');
  });

  const styleIds = (): string[] =>
    [...document.head.querySelectorAll('style[id^="sable-"]')].map((style) => style.id);

  it('keeps tweaks after the theme whichever lands first', () => {
    applyCustomTweaks(['.sable-button { color: red; }']);
    applyCustomTheme('/* @sable-theme */ :root { --primary-main: #fff; }');

    applyQuickCss('.btn { color: blue; }');

    expect(styleIds()).toEqual(['sable-custom-theme', 'sable-custom-tweaks', 'sable-quick-css']);
    expect(document.getElementById('sable-custom-tweaks')?.textContent).toBe(
      '.btn { color: red; }'
    );

    applyCustomTweaks([]);
    applyCustomTheme(undefined);
    applyQuickCss('');
    expect(styleIds()).toEqual([]);
  });

  it('keeps quick CSS after styles recreated later', () => {
    applyQuickCss('.btn { color: blue; }');
    applyCustomTweaks(['.sable-button { color: red; }']);
    applyCustomTheme('/* @sable-theme */ :root { --primary-main: #fff; }');

    expect(styleIds()).toEqual(['sable-custom-theme', 'sable-custom-tweaks', 'sable-quick-css']);
  });

  it('keeps quick CSS after stylesheets added later', async () => {
    applyQuickCss('.btn { color: blue; }');
    const lazy = document.createElement('style');
    lazy.id = 'lazy-component';
    document.head.append(lazy);

    await Promise.resolve();

    expect(document.head.lastElementChild?.id).toBe('sable-quick-css');

    lazy.remove();
  });
});

describe('applyFontFamily and applyFontFamilyMono', () => {
  const regular = (): string => document.documentElement.style.getPropertyValue('--font-family');
  const mono = (): string => document.documentElement.style.getPropertyValue('--font-family-mono');

  it('puts the chosen font first and keeps the default stack as the fallback', () => {
    applyFontFamily('  Inter  ');
    applyFontFamilyMono('  Consolas  ');

    expect(regular()).toBe('Inter, var(--font-family-base)');
    expect(mono()).toBe('Consolas, var(--font-family-mono-base)');
  });

  it('lets the theme font back in when the field is cleared', () => {
    applyFontFamily('Inter');
    applyFontFamilyMono('Consolas');
    applyFontFamily('   ');
    applyFontFamilyMono('   ');

    expect(regular()).toBe('');
  });
});
