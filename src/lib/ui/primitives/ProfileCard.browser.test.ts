import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

import ProfileCard from './ProfileCard.svelte';

const LONG_STATUS = 'A long status that needs scrolling to read in full. '.repeat(30);

function statusCard() {
  return render(ProfileCard, {
    displayName: 'Alice',
    userId: '@alice:example.test',
    color: '#abcdef',
    status: LONG_STATUS,
    statusEmoji: '💭',
  });
}

function overflowY(element: Element): string {
  return getComputedStyle(element).overflowY;
}

test('keyboard focus reveals the status and lets the reader scroll it', async () => {
  const screen = await statusCard();
  const status = screen.getByRole('region').nth(1);
  const node = () => status.element();
  document.querySelector<HTMLElement>('.profile-card-user-id')?.focus();
  await userEvent.unhover(node());
  expect(overflowY(node())).toBe('hidden');

  node().focus();
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await userEvent.keyboard('{Tab}');
  await expect.element(status).toHaveFocus();
  expect(overflowY(node())).toBe('auto');
  await userEvent.keyboard('{ArrowDown}');
  await expect.poll(() => node().scrollTop).toBeGreaterThan(0);
  await userEvent.keyboard(' ');
  await expect.poll(() => node().scrollTop).toBeGreaterThan(30);

  const bubble = document.querySelector<HTMLElement>('.profile-card-status');
  if (!bubble) throw new Error('the status bubble is not rendered');
  await userEvent.hover(bubble);
  await userEvent.unhover(bubble);
  expect(overflowY(node())).toBe('auto');
  await userEvent.keyboard('{Tab}');
  expect(overflowY(node())).toBe('hidden');
  await expect.poll(() => node().scrollTop).toBe(0);
});
