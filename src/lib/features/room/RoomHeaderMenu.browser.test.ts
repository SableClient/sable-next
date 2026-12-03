import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import { expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { RoomList } from '#lib/rooms/room-list.svelte.js';
import { roomView } from '#lib/test-support/room-views.js';

import RoomHeaderMenu from './RoomHeaderMenu.svelte';

const context = vi.hoisted(() => ({}) as { core: CoreClient; roomList: RoomList });
vi.mock('#lib/core/context.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/core/context.js')>()),
  useCoreClient: () => context.core,
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => context.roomList,
}));

const room = roomView({ name: 'General' });
const setRoomNotificationMode = vi.fn().mockResolvedValue(null);
const core = createCoreStub({
  rpc: {
    notifications: {
      settings: vi.fn().mockResolvedValue({ room: null, default: 'mentions' }),
      setRoomNotificationMode,
    },
  },
}) as unknown as CoreClient;
context.core = core;
context.roomList = new RoomList(core);
context.roomList.rooms = [room];

test('the header menu opens notification modes from the keyboard and applies one', async () => {
  await page.viewport(1280, 720);
  await render(RoomHeaderMenu, {
    room,
    canInvite: false,
    compact: false,
    onMarkRead: vi.fn(),
    onMarkUnread: vi.fn(),
    onInvite: vi.fn(),
    onMembers: vi.fn(),
    onSettings: vi.fn(),
    onReport: vi.fn(),
    onLeave: vi.fn(),
  });

  await page.getByRole('button', { name: 'More options' }).click();
  const trigger = page.getByRole('menuitem', { name: 'Notifications', exact: true });
  await expect.element(trigger).toBeVisible();
  (trigger.element() as HTMLElement).focus();
  await userEvent.keyboard('{ArrowRight}');

  const all = page.getByRole('menuitemradio', { name: 'All messages', exact: true });
  await expect.element(all).toBeVisible();
  await expect
    .element(page.getByRole('menuitemradio', { name: 'Mentions and keywords', exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole('menuitemradio', { name: 'Mute', exact: true }))
    .toBeVisible();
  await all.click();

  await vi.waitFor(() => {
    expect(setRoomNotificationMode).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      mode: 'all',
    });
  });
  await expect.element(trigger).not.toBeInTheDocument();
});
