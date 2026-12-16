import { invoke } from '@tauri-apps/api/core';

import { runtimeConfig } from '#lib/config/runtime-config.js';

import { isNativeMobile } from './os';

export type Address = { label: string; openStreetMap: boolean };
export type Place = Address & { latitude: number; longitude: number };

type NominatimPlace = {
  name?: string;
  address?: Record<string, string>;
  lat?: string;
  lon?: string;
};

const LOCALITY_KEYS = ['city', 'town', 'village', 'hamlet', 'municipality', 'county'];

export function nominatimLabel(place: NominatimPlace): string | null {
  const address = place.address ?? {};
  const street = [address.house_number, address.road].filter(Boolean).join(' ');
  const primary = place.name?.trim() || street || null;
  const locality = LOCALITY_KEYS.map((key) => address[key]).find(Boolean) ?? null;
  const parts = [primary, locality].filter((part): part is string => !!part);
  return parts.length === 0 ? null : [...new Set(parts)].join(', ');
}

async function systemLabel(latitude: number, longitude: number): Promise<string | null> {
  if (!isNativeMobile()) return null;
  try {
    return await invoke<string | null>('reverse_geocode', { latitude, longitude });
  } catch (error) {
    console.debug('[sable location] the system geocoder failed', error);
    return null;
  }
}

async function service(path: string, params: Record<string, string>): Promise<unknown> {
  const base = (await runtimeConfig()).geocoding.serviceUrl;
  if (base === null) return null;

  const url = new URL(`${base}/${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('accept-language', navigator.language);
  try {
    const response = await fetch(url);
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch (error) {
    console.debug('[sable location] the geocoding service failed', error);
    return null;
  }
}

async function serviceLabel(latitude: number, longitude: number): Promise<string | null> {
  const place = await service('reverse', {
    lat: String(latitude),
    lon: String(longitude),
    zoom: '18',
  });
  return place === null ? null : nominatimLabel(place as NominatimPlace);
}

function nominatimPlace(place: NominatimPlace): Place | null {
  const label = nominatimLabel(place);
  const latitude = Number(place.lat);
  const longitude = Number(place.lon);
  if (label === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { label, latitude, longitude, openStreetMap: true };
}

/** Once per settled point. The service's usage policy forbids per-keystroke or bulk lookups. */
export async function reverseGeocode(latitude: number, longitude: number): Promise<Address | null> {
  const system = await systemLabel(latitude, longitude);
  if (system !== null) return { label: system, openStreetMap: false };

  const label = await serviceLabel(latitude, longitude);
  return label === null ? null : { label, openStreetMap: true };
}

/** Run on a submitted query only. The service's usage policy forbids suggestions while typing. */
export async function searchPlaces(query: string): Promise<Place[]> {
  const trimmed = query.trim();
  if (trimmed === '') return [];

  if (isNativeMobile()) {
    try {
      const found = await invoke<Omit<Place, 'openStreetMap'>[]>('search_places', {
        query: trimmed,
      });
      if (found.length > 0) return found.map((place) => ({ ...place, openStreetMap: false }));
    } catch (error) {
      console.debug('[sable location] the system place search failed', error);
    }
  }

  const found = await service('search', { q: trimmed, limit: '5' });
  if (!Array.isArray(found)) return [];
  return found
    .map((place) => nominatimPlace(place as NominatimPlace))
    .filter((place): place is Place => place !== null);
}
