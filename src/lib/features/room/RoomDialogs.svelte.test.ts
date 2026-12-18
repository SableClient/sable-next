// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [], byId: () => undefined }),
}));

const toasts = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts }));

import { core } from '#lib/core/__mocks__/context.js';
import { roomView } from '#lib/test-support/room-views.js';

import RoomDialogs from './RoomDialogs.svelte';

test('reporting a room sends the reason and confirms it', async () => {
  const user = userEvent.setup();
  core.rpc.rooms.report.mockResolvedValue(null);
  render(RoomDialogs, {
    room: roomView({ room_id: '!room:example.org' }),
    roomId: '!room:example.org',
    roomName: 'General',
    topic: null,
    topicOpen: false,
    inviteOpen: false,
    jumpOpen: false,
    reportOpen: true,
    leaveOpen: false,
    settingsOpen: false,
    onJump: vi.fn(),
    onMatrixLink: vi.fn(),
  });

  const dialog = await screen.findByRole('dialog', { name: 'Report room' });
  await user.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Spam everywhere');
  await user.click(within(dialog).getByRole('button', { name: 'Report' }));

  await vi.waitFor(() => {
    expect(core.rpc.rooms.report).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      reason: 'Spam everywhere',
    });
    expect(toasts.info).toHaveBeenCalledWith('Report sent');
  });
});
