// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { CoreEvent, LiveLocationView } from '#src/generated/protocol';

const stop = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/presence.svelte.js', async (original) => ({
  ...(await original<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ peek: () => null }),
}));
vi.mock('./live-location.svelte.js', async (original) => ({
  ...(await original<typeof import('./live-location.svelte.js')>()),
  useLiveLocationSharing: () => ({ starting: new Set(), stop }),
}));
vi.mock(
  '#lib/ui/LocationMap.svelte',
  () => import('#lib/features/composer/LocationMapStub.test.svelte')
);

import { core } from '#lib/core/__mocks__/context.js';

import RoomLiveLocationBanner from './RoomLiveLocationBanner.svelte';

const share = (user: string, own: boolean, latitude: number): LiveLocationView => ({
  user_id: user,
  device_id: 'PHONE',
  latitude,
  longitude: 2,
  accuracy: null,
  started_at: 0,
  ends_at: 900_000,
  updated_at: 0,
  this_device: own,
});

test('the banner follows the shares of the room and stops only our own', async () => {
  const user = userEvent.setup();
  const bob = share('@bob:example.org', false, 10);
  let emit: (event: CoreEvent) => void = () => {};
  core.subscribeEvents.mockImplementation((listener: typeof emit) => {
    emit = listener;
    return () => {};
  });
  core.rpc.live_location.subscribe.mockResolvedValue({ subscription: 1, shares: [bob] });
  render(RoomLiveLocationBanner, { roomId: '!room:example.org', members: [] });

  await screen.findByText('room.liveLocationPerson:@bob:example.org');
  expect(screen.queryByRole('button', { name: 'room.liveLocationStop' })).toBeNull();

  const me = share('@me:example.org', true, 20);
  emit({ type: 'live_locations_view', subscription: 1, shares: [bob, me] });
  await screen.findByText('room.liveLocationPeople:2');
  await user.click(screen.getByRole('button', { name: 'room.liveLocationStop' }));
  expect(stop).toHaveBeenCalledWith('!room:example.org');

  await user.click(screen.getByRole('button', { name: 'room.liveLocationView' }));
  expect(await screen.findByTestId('map-center')).toHaveTextContent('10,2');
  await user.click(screen.getByRole('button', { name: /@me:example\.org/ }));
  expect(screen.getByTestId('map-center')).toHaveTextContent('20,2');

  emit({ type: 'live_locations_view', subscription: 1, shares: [] });
  await vi.waitFor(() => {
    expect(screen.queryByRole('region')).toBeNull();
  });
});
