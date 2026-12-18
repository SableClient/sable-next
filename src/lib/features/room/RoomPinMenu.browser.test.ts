import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js');
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';

import RoomPinMenuHarness from './RoomPinMenuHarness.test.svelte';

Object.assign(core.rpc.timeline, {
  subscribePins: vi.fn(() =>
    Promise.resolve({ subscription: 1, pins: { pinned_ids: [], unread: 0, fresh_ids: [] } })
  ),
  unsubscribe: vi.fn(() => Promise.resolve(null)),
});

afterEach(async () => {
  await page.viewport(414, 800);
});

test('the pin menu is portalled out of the room header onto the overlay layer', async () => {
  await page.viewport(1280, 900);
  const screen = await render(RoomPinMenuHarness, {
    inHeader: true,
    menu: { roomId: '!room:example.test', members: [], canPin: false, onJump: () => {} },
  });

  await userEvent.click(screen.getByRole('button', { name: 'Pinned messages' }));

  const menu = document.querySelector('.pin-menu');
  expect(menu).not.toBeNull();
  expect(menu?.closest('.room-header')).toBeNull();
});
