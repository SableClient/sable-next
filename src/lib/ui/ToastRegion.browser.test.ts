import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import ToastRegion from './ToastRegion.svelte';
import { toasts } from './toasts.svelte.js';

afterEach(() => {
  for (const toast of toasts.items) toasts.dismiss(toast.id);
});

test('on a phone an undo toast keeps a readable message', async () => {
  await page.viewport(320, 600);
  await render(ToastRegion, { dismissLabel: 'Schließen' });
  toasts.undoable('Nachricht gelöscht', { label: 'Rückgängig machen', onUndo: () => {} });

  await expect.element(page.getByText('Nachricht gelöscht')).toBeVisible();
  const message = document.querySelector('.toast span');
  if (!message) throw new Error('Expected a toast message');
  expect(message.getBoundingClientRect().width).toBeGreaterThan(100);
});
