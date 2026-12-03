import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { roomView } from '#lib/test-support/room-views.js';

import type { RoomPanels } from './room-panels.svelte.js';
import RoomDetailsPanel from './RoomDetailsPanel.svelte';

const context = vi.hoisted(() => ({}) as { core: CoreClient });
vi.mock('#lib/core/context.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/core/context.js')>()),
  useCoreClient: () => context.core,
}));
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));
context.core = createCoreStub() as unknown as CoreClient;

test('the room details drawer is a dialog named after the room', async () => {
  await page.viewport(375, 812);
  const room = roomView({ name: 'General' });
  await render(RoomDetailsPanel, {
    open: true,
    panels: {} as RoomPanels,
    room,
    roomSession: { powerTags: null, alwaysListedFrom: null, widgets: [] },
    memberLoader: { roomId: room.room_id, members: [], loading: false },
    rules: null,
    rulesSourceName: null,
    onMatrixLink: vi.fn(),
    onMemberProfile: vi.fn(),
    onJump: vi.fn(),
    onMarkRead: vi.fn(),
    onMarkUnread: vi.fn(),
    onInvite: vi.fn(),
    onSettings: vi.fn(),
    onReport: vi.fn(),
    onLeave: vi.fn(),
    onSearch: vi.fn(),
    onJumpToTime: vi.fn(),
    onOpenThread: vi.fn(),
  });

  await expect.element(page.getByRole('dialog', { name: 'General' })).toBeVisible();
});
