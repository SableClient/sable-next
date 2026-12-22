// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [], byId: () => undefined }),
}));

import { roomView } from '#lib/test-support/room-views.js';

import RoomHeaderMenu from './RoomHeaderMenu.svelte';

function renderMenu(
  onClose?: () => void,
  onReport = vi.fn(),
  room = null as RoomListItemView | null,
  onCall?: (camera: boolean) => void
) {
  render(RoomHeaderMenu, {
    room,
    canInvite: false,
    compact: false,
    onMarkRead: vi.fn(),
    onMarkUnread: vi.fn(),
    onInvite: vi.fn(),
    onMembers: vi.fn(),
    onSettings: vi.fn(),
    onReport,
    onLeave: vi.fn(),
    onClose,
    onCall,
  });
}

test('the room menu closes the open chat', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  renderMenu(onClose);

  await user.click(screen.getByRole('button', { name: 'More options' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Close chat' }));

  expect(onClose).toHaveBeenCalledOnce();
});

test('the room menu offers no close item where the header has a back button', async () => {
  const user = userEvent.setup();
  renderMenu();

  await user.click(screen.getByRole('button', { name: 'More options' }));
  await screen.findByRole('menu');

  expect(screen.queryByRole('menuitem', { name: 'Close chat' })).toBeNull();
});

test('the room menu offers to report the room', async () => {
  const user = userEvent.setup();
  const onReport = vi.fn();
  renderMenu(undefined, onReport, roomView());

  await user.click(screen.getByRole('button', { name: 'More options' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Report room' }));

  expect(onReport).toHaveBeenCalledOnce();
});

test.each([
  ['Voice call', false],
  ['Video call', true],
] as const)('the room menu starts a %s', async (name, camera) => {
  const user = userEvent.setup();
  const onCall = vi.fn();
  renderMenu(undefined, undefined, roomView(), onCall);

  await user.click(screen.getByRole('button', { name: 'More options' }));
  await user.click(await screen.findByRole('menuitem', { name }));

  expect(onCall).toHaveBeenCalledExactlyOnceWith(camera);
});

test('the room menu joins a running call without asking for its kind', async () => {
  const user = userEvent.setup();
  const onCall = vi.fn();
  renderMenu(
    undefined,
    undefined,
    { ...roomView(), call_participants: ['@bob:example.org'] },
    onCall
  );

  await user.click(screen.getByRole('button', { name: 'More options' }));
  expect(screen.queryByRole('menuitem', { name: 'Video call' })).not.toBeInTheDocument();
  await user.click(await screen.findByRole('menuitem', { name: 'Join call' }));

  expect(onCall).toHaveBeenCalledExactlyOnceWith(false);
});
