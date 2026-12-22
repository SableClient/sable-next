// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { expect, test, vi } from 'vitest';

import LazyModule from './LazyModule.svelte';

const children = createRawSnippet((module: () => unknown) => ({
  render: () => `<p>${String(module())}</p>`,
}));

test('renders the module once it has loaded', async () => {
  const load = vi.fn(() => Promise.resolve('loaded'));
  render(LazyModule, { load, children });

  expect(screen.queryByText('loaded')).toBeNull();
  expect(await screen.findByText('loaded')).toBeInTheDocument();
  expect(load).toHaveBeenCalledOnce();
});

test('leaves a failed load unhandled so a replaced build can reload', async () => {
  const error = new Error('Failed to fetch dynamically imported module');
  const unhandled = vi.fn();
  const listeners = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', unhandled);

  try {
    const { container } = render(LazyModule, { load: () => Promise.reject(error), children });
    await vi.waitFor(() => {
      expect(unhandled).toHaveBeenCalledWith(error, expect.anything());
    });
    expect(container.querySelector('p')).toBeNull();
  } finally {
    process.removeAllListeners('unhandledRejection');
    for (const listener of listeners) process.on('unhandledRejection', listener);
  }
});
