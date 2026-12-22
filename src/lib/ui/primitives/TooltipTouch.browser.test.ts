import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import TooltipHostHarness from './TooltipHostHarness.test.svelte';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('a touch-only device builds a tooltip only for the trigger a keyboard focuses', async () => {
  const media = window.matchMedia.bind(window);
  vi.stubGlobal('matchMedia', (query: string) =>
    media(query === '(any-hover: hover)' ? 'not all' : query)
  );
  const onclick = vi.fn();
  await render(TooltipHostHarness, { format: () => 'Second', onclick });
  const contents = () => document.querySelectorAll('[data-tooltip-content]');
  const first = page.getByRole('button', { name: 'First' });

  await expect.element(first).not.toHaveAttribute('data-delay-duration');
  await userEvent.tab();
  await expect.element(first).toHaveFocus();
  await vi.waitFor(() => {
    expect(contents()).toHaveLength(1);
    expect(contents()[0]).toHaveTextContent('First');
  });
  await expect.element(first).toHaveAccessibleDescription('First');

  await userEvent.tab();
  await vi.waitFor(() => {
    expect(contents()).toHaveLength(1);
    expect(contents()[0]).toHaveTextContent('Second');
  });

  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => {
    expect(contents()).toHaveLength(0);
  });

  await userEvent.click(page.getByRole('button', { name: 'Four' }));
  expect(onclick).toHaveBeenCalledOnce();
  expect(contents()).toHaveLength(0);
});
