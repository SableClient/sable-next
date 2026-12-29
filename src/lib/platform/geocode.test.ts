import { afterEach, expect, test, vi } from 'vitest';

const core = vi.hoisted(() => ({ invoke: vi.fn() }));
const os = vi.hoisted(() => ({ isNativeMobile: vi.fn(() => false) }));
const config = vi.hoisted(() => ({
  runtimeConfig: vi.fn(() => Promise.resolve({ geocoding: { serviceUrl: null as string | null } })),
}));

vi.mock('@tauri-apps/api/core', () => core);
vi.mock('./os', () => os);
vi.mock('#lib/config/runtime-config.js', () => config);

import { nominatimLabel, reverseGeocode, searchPlaces } from './geocode';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function serviceAt(serviceUrl: string | null): void {
  config.runtimeConfig.mockResolvedValue({ geocoding: { serviceUrl } });
}

test('a named place keeps its name and adds the town', () => {
  expect(
    nominatimLabel({
      name: 'Tour Eiffel',
      address: { road: 'Avenue Gustave Eiffel', city: 'Paris' },
    })
  ).toBe('Tour Eiffel, Paris');
});

test('the system geocoder answers first on a phone', async () => {
  os.isNativeMobile.mockReturnValue(true);
  core.invoke.mockResolvedValue('5 Rue Haute, 75001 Paris, France');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  expect(await reverseGeocode(48.8, 2.3)).toEqual({
    label: '5 Rue Haute, 75001 Paris, France',
    openStreetMap: false,
  });
  expect(fetch).not.toHaveBeenCalled();
});

test('a phone without a system answer falls back to the configured service', async () => {
  os.isNativeMobile.mockReturnValue(true);
  core.invoke.mockResolvedValue(null);
  serviceAt('https://geo.example.org');
  const fetch = vi.fn((_input: URL) =>
    Promise.resolve(Response.json({ name: '', address: { road: 'Rue Haute', city: 'Paris' } }))
  );
  vi.stubGlobal('fetch', fetch);

  expect(await reverseGeocode(48.8, 2.3)).toEqual({
    label: 'Rue Haute, Paris',
    openStreetMap: true,
  });
  const url = new URL(String(fetch.mock.calls[0]?.[0]));
  expect(url.origin + url.pathname).toBe('https://geo.example.org/reverse');
  expect(url.searchParams.get('lat')).toBe('48.8');
});

test('without a configured service there is no lookup', async () => {
  serviceAt(null);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  expect(await reverseGeocode(48.8, 2.3)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test('a search with no system answer asks the service and drops unusable places', async () => {
  os.isNativeMobile.mockReturnValue(false);
  serviceAt('https://geo.example.org');
  const fetch = vi.fn((_input: URL) =>
    Promise.resolve(
      Response.json([
        { name: 'Tour Eiffel', address: { city: 'Paris' }, lat: '48.8584', lon: '2.2945' },
        { name: '', address: {}, lat: '1', lon: '2' },
      ])
    )
  );
  vi.stubGlobal('fetch', fetch);

  expect(await searchPlaces('eiffel')).toEqual([
    { label: 'Tour Eiffel, Paris', latitude: 48.8584, longitude: 2.2945, openStreetMap: true },
  ]);
  const url = new URL(String(fetch.mock.calls[0]?.[0]));
  expect(url.pathname).toBe('/search');
  expect(url.searchParams.get('q')).toBe('eiffel');
});
