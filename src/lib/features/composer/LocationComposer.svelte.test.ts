// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const geolocation = vi.hoisted(() => ({
  currentFix: vi.fn(),
  locates: vi.fn(() => true),
  locationOffered: vi.fn(() => Promise.resolve(true)),
}));
const geocode = vi.hoisted(() => ({ reverseGeocode: vi.fn(), searchPlaces: vi.fn() }));

vi.mock('#lib/platform/geolocation.js', () => geolocation);
vi.mock('#lib/platform/geocode.js', () => geocode);
vi.mock(
  '#lib/features/room/media/LocationMap.svelte',
  () => import('./LocationMapStub.test.svelte')
);
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import LocationComposer from './LocationComposer.svelte';

beforeEach(() => {
  geolocation.currentFix.mockResolvedValue({ kind: 'unavailable' });
  geocode.reverseGeocode.mockResolvedValue(null);
  geocode.searchPlaces.mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
});

async function setup(onSend = vi.fn(), roomName: string | null = null) {
  const view = render(LocationComposer, { open: true, onSend, roomName });
  await screen.findByRole('dialog');
  return { user: userEvent.setup(), onSend, view };
}

const send = () => screen.getByRole('button', { name: 'composer.locationSend' });
const address = () => screen.getByRole('textbox', { name: 'composer.locationName' });
const useCurrent = () => screen.queryByRole('button', { name: /composer\.locationUseCurrent/ });

async function pan(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'pan' }));
}

test('nothing can be sent before the pin lands somewhere', async () => {
  await setup();

  expect(send()).toBeDisabled();
});

test('the map opens on the current fix', async () => {
  geolocation.currentFix.mockResolvedValue({
    kind: 'fix',
    fix: { latitude: 1.5, longitude: -2.5, accuracy: 12.4 },
  });
  const { user, onSend } = await setup();

  await vi.waitFor(() => {
    expect(screen.getByTestId('map-center')).toHaveTextContent('1.5,-2.5');
  });
  expect(screen.getByTestId('map-accuracy')).toHaveTextContent('12.4');
  expect(screen.getByText('1.5, -2.5 · ±12 m')).toBeInTheDocument();
  await user.click(send());

  expect(onSend).toHaveBeenCalledWith('1.5,-2.5', 'geo:1.5,-2.5;u=12');
});

test('the fix shows as busy while the dialog waits for it', async () => {
  let answer: (value: unknown) => void = () => {};
  geolocation.currentFix.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await setup();

  await vi.waitFor(() => {
    expect(useCurrent()).toBeDisabled();
  });
  answer({ kind: 'unavailable' });
  await vi.waitFor(() => {
    expect(useCurrent()).toBeEnabled();
  });
});

test('a point picked from too far out cannot be sent', async () => {
  const { user } = await setup();

  await user.click(await screen.findByRole('button', { name: 'zoom out' }));

  expect(send()).toBeDisabled();
  expect(screen.getByText('composer.locationZoomIn')).toBeInTheDocument();
});

test('zooming in far enough on the same point looks up its address', async () => {
  geocode.reverseGeocode.mockResolvedValue({ label: 'Tour Eiffel, Paris', openStreetMap: false });
  const { user } = await setup();

  await user.click(await screen.findByRole('button', { name: 'zoom out' }));
  await user.click(screen.getByRole('button', { name: 'pan' }));

  await vi.waitFor(() => {
    expect(address()).toHaveValue('Tour Eiffel, Paris');
  });
  expect(send()).toBeEnabled();
});

test('a position that arrives after cancelling is not kept', async () => {
  const { user, view } = await setup();
  await vi.waitFor(() => {
    expect(useCurrent()).toBeEnabled();
  });
  let answer: (value: unknown) => void = () => {};
  geolocation.currentFix.mockReturnValue(new Promise((resolve) => (answer = resolve)));

  await user.click(useCurrent() as HTMLElement);
  await user.click(screen.getByRole('button', { name: 'common.cancel' }));
  answer({ kind: 'fix', fix: { latitude: 1.5, longitude: -2.5 } });
  geolocation.currentFix.mockResolvedValue({ kind: 'unavailable' });
  await view.rerender({ open: true });

  expect((await screen.findByTestId('map-center')).textContent).toBe(',');
});

test('the room the location goes to is named', async () => {
  await setup(vi.fn(), 'Weekend trip');

  expect(screen.getByText(/composer\.locationOnceTo/)).toBeInTheDocument();
});

test('the looked-up address becomes the label', async () => {
  geocode.reverseGeocode.mockResolvedValue({ label: 'Tour Eiffel, Paris', openStreetMap: false });
  const { user, onSend } = await setup();

  await pan(user);
  await vi.waitFor(() => {
    expect(address()).toHaveValue('Tour Eiffel, Paris');
  });
  await user.click(send());

  expect(onSend).toHaveBeenCalledWith('Tour Eiffel, Paris', 'geo:48.8584,2.2945');
});

test('an address typed by hand is not overwritten by the lookup', async () => {
  let answer: (value: unknown) => void = () => {};
  geocode.reverseGeocode.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const { user, onSend } = await setup();

  await pan(user);
  await user.type(address(), 'Home');
  answer({ label: 'Tour Eiffel, Paris', openStreetMap: false });
  await vi.waitFor(() => {
    expect(geocode.reverseGeocode).toHaveBeenCalled();
  });
  await user.click(send());

  expect(onSend).toHaveBeenCalledWith('Home', 'geo:48.8584,2.2945');
});

test('a typed name follows a nudge of the pin but not a move elsewhere', async () => {
  const { user } = await setup();

  await pan(user);
  await user.type(address(), 'Home');
  await user.click(screen.getByRole('button', { name: 'nudge' }));
  expect(address()).toHaveValue('Home');

  await user.click(screen.getByRole('button', { name: 'pan again' }));
  expect(address()).toHaveValue('');
});

test('a searched place moves the pin and names it', async () => {
  geocode.searchPlaces.mockResolvedValue([
    { label: 'Tour Eiffel, Paris', latitude: 48.8584, longitude: 2.2945, openStreetMap: true },
  ]);
  const { user, onSend } = await setup();

  await user.type(screen.getByRole('searchbox'), 'eiffel{Enter}');
  await user.click(await screen.findByRole('button', { name: 'Tour Eiffel, Paris' }));

  expect(geocode.searchPlaces).toHaveBeenCalledWith('eiffel');
  expect(screen.getByTestId('map-center')).toHaveTextContent('48.8584,2.2945');
  expect(screen.getByText('composer.locationAddressCredit')).toBeInTheDocument();
  await user.click(send());
  expect(onSend).toHaveBeenCalledWith('Tour Eiffel, Paris', 'geo:48.8584,2.2945');
});

test('typing a search sends nothing until it is submitted', async () => {
  const { user } = await setup();

  await user.type(screen.getByRole('searchbox'), 'eiffel');

  expect(geocode.searchPlaces).not.toHaveBeenCalled();
});

test('without an address the coordinates stand in', async () => {
  const { user, onSend } = await setup();

  await pan(user);
  await user.click(send());

  expect(onSend).toHaveBeenCalledWith('48.8584,2.2945', 'geo:48.8584,2.2945');
});

test('a failed fix on open stays quiet', async () => {
  geolocation.currentFix.mockResolvedValue({ kind: 'unavailable' });
  await setup();

  await vi.waitFor(() => {
    expect(geolocation.currentFix).toHaveBeenCalled();
  });
  expect(screen.queryByText(/composer\.locationUnavailable/)).not.toBeInTheDocument();
});

test('asking for the position again explains a refusal, and the map still works', async () => {
  geolocation.currentFix.mockResolvedValue({ kind: 'denied' });
  const { user } = await setup();

  const current = await vi.waitFor(() => {
    const button = useCurrent();
    if (!button) throw new Error('no current-location button');
    return button;
  });
  await user.click(current);
  expect(await screen.findByText(/composer\.locationDeniedHelp/)).toHaveAttribute('role', 'status');
  await pan(user);

  expect(screen.queryByText(/composer\.locationDeniedHelp/)).not.toBeInTheDocument();
  expect(send()).toBeEnabled();
});

test('an address for a point the pin has left is dropped', async () => {
  let answer: (value: unknown) => void = () => {};
  geocode.reverseGeocode
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    .mockResolvedValueOnce(null);
  const { user, onSend } = await setup();

  await pan(user);
  await vi.waitFor(() => {
    expect(geocode.reverseGeocode).toHaveBeenCalledTimes(1);
  });
  await user.click(screen.getByRole('button', { name: 'pan again' }));
  answer({ label: 'Tour Eiffel, Paris', openStreetMap: false });
  await vi.waitFor(() => {
    expect(geocode.reverseGeocode).toHaveBeenCalledTimes(2);
  });
  await user.click(send());

  expect(onSend).toHaveBeenCalledWith('51.5,-0.12', 'geo:51.5,-0.12');
});

test('a build without the native plugin takes the button back once it knows', async () => {
  geolocation.locationOffered.mockResolvedValue(false);
  await setup();

  await vi.waitFor(() => {
    expect(useCurrent()).not.toBeInTheDocument();
  });
});
