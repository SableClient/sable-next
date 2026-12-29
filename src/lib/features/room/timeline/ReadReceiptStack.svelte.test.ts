// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

import ReadReceiptStack from './ReadReceiptStack.svelte';

afterEach(() => {
  core.fetchMedia.mockReset();
  vi.restoreAllMocks();
});

const members = [
  {
    user_id: '@bob:example.org',
    display_name: 'Bob',
    real_name: 'Bob',
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  },
  {
    user_id: '@carol:example.org',
    display_name: 'Carol',
    real_name: 'Carol',
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  },
];

test('opens profiles from each face', async () => {
  const user = userEvent.setup();
  const onProfile = vi.fn();
  render(
    ReadReceiptStack,
    {
      readers: ['@bob:example.org', '@carol:example.org'],
      members,
      onOpen: () => {},
      onProfile,
    },
    { wrapper: TooltipProvider }
  );

  const bob = screen.getByRole('button', { name: 'Open Bob’s profile' });
  expect(screen.getByRole('button', { name: 'Open Carol’s profile' })).toBeInTheDocument();
  expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();

  await user.click(bob);
  expect(onProfile).toHaveBeenCalledWith('@bob:example.org', bob);
});

test('uses a single chip that opens the list on coarse pointers', async () => {
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    if (query === '(pointer: coarse)') {
      const mediaQuery = matchMedia(query);
      Object.defineProperty(mediaQuery, 'matches', { value: true });
      return mediaQuery;
    }
    return matchMedia(query);
  });

  const user = userEvent.setup();
  let anchor: HTMLButtonElement | null = null;
  render(
    ReadReceiptStack,
    {
      readers: ['@bob:example.org', '@carol:example.org'],
      members,
      onOpen: (element: HTMLButtonElement) => {
        anchor = element;
      },
      onProfile: () => {},
    },
    { wrapper: TooltipProvider }
  );

  const chip = screen.getByRole('button', { name: 'Seen by Bob and Carol. Open the list.' });
  expect(chip).toHaveClass('chip');
  expect(screen.queryByRole('button', { name: 'Open Bob’s profile' })).not.toBeInTheDocument();

  await user.click(chip);
  expect(anchor).toBe(chip);
});
