// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';

import Avatar from './Avatar.svelte';

afterEach(() => {
  core.fetchMedia.mockReset();
  vi.useRealTimers();
});

function root(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.avatar-root');
  if (!element) throw new Error('avatar not rendered');
  return element;
}

function fallback(): HTMLElement | null {
  return root().querySelector('.avatar-fallback');
}

test('a picture the media layer cannot fetch falls back to the initials at once', async () => {
  vi.useFakeTimers();
  core.fetchMedia.mockRejectedValue(new Error('gone'));
  render(Avatar, {
    props: { src: 'mxc://example.org/gone', name: 'Sable', id: '@sable:example.org' },
  });

  await vi.advanceTimersByTimeAsync(0);

  expect(fallback()?.style.display).toBe('');
});

test('a remote avatar keeps the initials instead of fetching it', () => {
  render(Avatar, {
    props: { src: 'https://tracker.example/pixel.png', name: 'Sable', openable: true },
  });

  expect(root().querySelector('img')).toBeNull();
  expect(fallback()).toBeInTheDocument();
  expect(root().parentElement).not.toHaveClass('avatar-button');
});

test('an avatar that opens is one button named after its owner', () => {
  render(Avatar, {
    props: { src: 'mxc://example.org/avatar', name: 'Sable', openable: true },
  });

  expect(screen.getByRole('button', { name: 'View avatar of Sable' })).toContainElement(root());
  expect(screen.queryByRole('img')).toBeNull();
});
