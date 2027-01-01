// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import VoiceLobby from './VoiceLobby.svelte';
import VoiceLobbyHarness from './VoiceLobbyHarness.test.svelte';

test('shows the permission error when joining is forbidden', () => {
  render(VoiceLobby, {
    props: {
      participants: [],
      members: [],
      media: { microphone: true, camera: false },
      joining: false,
      canJoin: false,
      hasPermission: false,
      onChange: vi.fn(),
      onJoin: vi.fn(),
    },
  });

  expect(screen.getByText(/You don’t have permission to join\./)).toBeInTheDocument();
});

test('says the homeserver cannot host calls when it has no call server', () => {
  render(VoiceLobby, {
    props: {
      participants: [],
      members: [],
      media: { microphone: true, camera: false },
      joining: false,
      canJoin: false,
      hasPermission: true,
      hasFocus: false,
      onChange: vi.fn(),
      onJoin: vi.fn(),
    },
  });

  expect(screen.getByText(/This homeserver can’t host calls\./)).toBeInTheDocument();
  expect(screen.queryByText(/You don’t have permission to join/)).not.toBeInTheDocument();
});

function dock(container: HTMLElement) {
  const element = container.querySelector<HTMLElement>('.dock');
  if (!element) throw new Error('no call dock');
  return within(element);
}

function mountJoinable(extra: Record<string, unknown> = {}) {
  return render(VoiceLobbyHarness, {
    props: {
      participants: ['@alice:example.org', '@bob:example.org'],
      members: [],
      media: { microphone: false, camera: false },
      joining: false,
      canJoin: true,
      hasPermission: true,
      roomName: 'Hangout',
      selfId: '@me:example.org',
      onChange: vi.fn(),
      onJoin: vi.fn(),
      ...extra,
    },
  });
}

test('joins and opens call settings from the dock', async () => {
  const onJoin = vi.fn();
  const onOpenSettings = vi.fn();
  const user = userEvent.setup();
  const { container } = mountJoinable({ onJoin, onOpenSettings });

  await user.click(dock(container).getByRole('button', { name: 'Call settings' }));
  expect(onOpenSettings).toHaveBeenCalledOnce();
  await user.click(dock(container).getByRole('button', { name: /Join voice/ }));
  expect(onJoin).toHaveBeenCalledOnce();
});
