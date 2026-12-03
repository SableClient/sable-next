import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { RoomListItemView, RoomPowerLevelsView } from '#src/generated/protocol';
import { setLanguage } from '#lib/i18n.js';

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({
    rooms: [],
    byId: () => undefined,
    labelFor: () => 'Linux gaming',
  }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import RoomSpacesSettings from './RoomSpacesSettings.svelte';

const levels: RoomPowerLevelsView = {
  ban: 50,
  kick: 50,
  redact: 50,
  invite: 0,
  events_default: 0,
  state_default: 50,
  users_default: 0,
  events: {},
  users: {},
  notifications_room: 50,
};

test('on a phone a parent space keeps a readable name next to its buttons', async () => {
  await setLanguage('de');
  await page.viewport(360, 800);
  Object.assign(core.rpc.room_state, {
    eventsRaw: vi.fn(() =>
      Promise.resolve([{ state_key: '!other:far.example', content: { via: ['far.example'] } }])
    ),
  });

  try {
    await render(RoomSpacesSettings, {
      room: { room_id: '!room:home.example' } as RoomListItemView,
      levels,
      ownPowerLevel: 100,
    });

    await expect.poll(() => document.querySelector('.spaces li .name')).not.toBeNull();
    const row = document.querySelector('.spaces li');
    const name = document.querySelector('.spaces li .name');
    if (!row || !name) throw new Error('Expected a parent space row');
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    expect(name.getBoundingClientRect().width).toBeGreaterThan(60);
  } finally {
    await setLanguage('en');
  }
});
