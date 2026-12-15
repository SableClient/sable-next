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

test('a reply context shows its sender and announces who is being replied to', () => {
  const { container } = render(ComposerContextBanner, {
    props: {
      context: { kind: 'reply', eventId: '$one:example.org', sender: 'Alice', body: 'Hello' },
    },
  });

  expect(screen.getByText('Replying to Alice')).toHaveClass('screen-reader-only');
  expect(container.querySelector('.context-sender')).toHaveTextContent('Alice');
  expect(container.querySelector('.context-reply-icon svg')).toBeInTheDocument();
  expect(screen.getByText('Hello')).toBeInTheDocument();
});

test('an edit context offers no reply controls', () => {
  render(ComposerContextBanner, {
    props: { context: { kind: 'edit', eventId: '$one:example.org', body: 'look at this' } },
  });

  expect(screen.queryByText(/Replying to/)).not.toBeInTheDocument();
  expect(screen.getAllByRole('button')).toHaveLength(1);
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

test('a scheduled message context has nothing to jump to', () => {
  render(ComposerContextBanner, {
    props: {
      context: { kind: 'schedule', eventId: 'queued', body: 'later' },
      onJump: vi.fn(),
    },
  });

  expect(screen.queryByRole('button', { name: 'later' })).not.toBeInTheDocument();
});

test('the reply banner keeps its last context while it slides out', async () => {
  const { container, rerender } = render(ComposerContextBanner, {
    props: {
      context: { kind: 'reply', eventId: '$one:example.org', sender: 'Alice', body: 'Hello' },
    },
  });

  await rerender({ context: null as never });

  expect(container.querySelector('.context-sender')).toHaveTextContent('Alice');
  expect(screen.getByRole('button', { name: 'Mute reply notification' })).toBeInTheDocument();
});
