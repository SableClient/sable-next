import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/core/context.js');

import '../../../styles.css';
import InAppBanner from './InAppBanner.svelte';
import type { Banner } from './in-app-banners.svelte';

const banner: Banner = {
  roomId: '!room:example.org',
  userId: '@me:example.org',
  eventId: '$one',
  title: 'Room',
  body: 'Bob: hello',
  segments: ['Bob: hello'],
  avatar: null,
  mention: true,
  count: 2,
  revision: 1,
};

function props(overrides: Record<string, unknown> = {}) {
  return {
    banner,
    depth: 0,
    behind: 0,
    behindMentions: 0,
    onopen: vi.fn(),
    ondismiss: vi.fn(),
    onexpand: vi.fn(),
    onreply: vi.fn().mockResolvedValue(undefined),
    onengage: vi.fn(),
    ...overrides,
  };
}

test('tapping the banner opens the room and the close button dismisses it', async () => {
  const handlers = props();
  const screen = await render(InAppBanner, handlers);

  await screen.getByText('Bob: hello').click();
  expect(handlers.onopen).toHaveBeenCalledOnce();

  await screen.getByRole('button', { name: 'Dismiss' }).click();
  expect(handlers.ondismiss).toHaveBeenCalledOnce();
});

test('a quick reply sends the typed text', async () => {
  const handlers = props();
  const screen = await render(InAppBanner, handlers);

  await screen.getByRole('button', { name: 'Reply' }).click();
  const input = screen.getByRole('textbox', { name: 'Reply to Room' });
  await expect.element(input).toHaveFocus();
  await userEvent.type(input, 'on my way{Enter}');

  expect(handlers.onreply).toHaveBeenCalledExactlyOnceWith('on my way');
  expect(handlers.onopen).not.toHaveBeenCalled();
});

test('a failed reply keeps the draft and says so on the banner', async () => {
  const handlers = props({ onreply: vi.fn().mockRejectedValue(new Error('offline')) });
  const screen = await render(InAppBanner, handlers);

  await screen.getByRole('button', { name: 'Reply' }).click();
  const input = screen.getByRole('textbox', { name: 'Reply to Room' });
  await userEvent.type(input, 'hi{Enter}');

  await expect.element(screen.getByRole('alert')).toHaveTextContent('Reply not sent. Try again.');
  await expect.element(input).toHaveValue('hi');
});
