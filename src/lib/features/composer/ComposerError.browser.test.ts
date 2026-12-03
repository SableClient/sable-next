import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import { setLanguage } from '#lib/i18n.js';

import ComposerError from './ComposerError.svelte';

test('on a phone the error text keeps its width next to long action labels', async () => {
  await setLanguage('de');
  await page.viewport(360, 800);

  try {
    await render(ComposerError, {
      message:
        'Die Nachricht konnte nicht gesendet werden, weil die Verbindung unterbrochen wurde.',
      onRetry: () => {},
      action: { label: 'Sicherheitseinstellungen öffnen', run: () => {} },
      onDismiss: () => {},
    });

    const text = document.querySelector('.composer-error-text');
    if (!text) throw new Error('Expected the error text');
    expect(text.getBoundingClientRect().width).toBeGreaterThan(150);
  } finally {
    await setLanguage('en');
  }
});
