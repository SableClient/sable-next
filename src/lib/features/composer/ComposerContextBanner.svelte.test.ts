// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
}));

import ComposerContextBanner from './ComposerContextBanner.svelte';

test('the reply preview shows the plain text the timeline shows, never the formatted body', () => {
  const { container } = render(ComposerContextBanner, {
    props: {
      context: {
        kind: 'reply',
        eventId: '$one:example.org',
        sender: 'Alice',
        body: 'both',
        html: '<strong><em>both</em></strong>',
      },
    },
  });
  const preview = container.querySelector('.context-body');
  expect(preview).toHaveTextContent('both');
  expect(preview?.querySelector('strong, em')).toBeNull();
});

test('clicking the quoted message jumps to it', async () => {
  const onJump = vi.fn();
  render(ComposerContextBanner, {
    props: {
      context: { kind: 'reply', eventId: '$one:example.org', sender: 'Alice', body: 'Hello' },
      onJump,
    },
  });

  await userEvent.click(screen.getByRole('button', { name: 'Hello' }));
  expect(onJump).toHaveBeenCalledWith('$one:example.org');
});
