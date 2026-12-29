// @vitest-environment happy-dom

import i18next from 'i18next';
import { flushSync } from 'svelte';
import { expect, test } from 'vitest';

import { i18n } from './i18n.js';
import { currentDirection } from './language.svelte.js';

test('i18n.t reads re-run when a bundle adds a translation', () => {
  const seen: string[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      seen.push(i18n.t('probe', { ns: 'zz' }));
    });
  });

  try {
    flushSync();
    expect(seen.at(-1)).toBe('probe');

    i18next.addResource('en', 'zz', 'probe', 'Probe');
    flushSync();

    expect(seen.at(-1)).toBe('Probe');
  } finally {
    stop();
    i18next.removeResourceBundle('en', 'zz');
  }
});

test('a right-to-left language mirrors the document', async () => {
  try {
    await i18next.changeLanguage('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(currentDirection()).toBe('rtl');
  } finally {
    await i18next.changeLanguage('en');
  }
  expect(document.documentElement.dir).toBe('ltr');
  expect(currentDirection()).toBe('ltr');
});
