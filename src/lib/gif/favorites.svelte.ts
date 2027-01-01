import * as v from 'valibot';

import { lenientArray } from '#lib/lenient-array.js';
import { readJson, writeJson } from '#lib/platform/local-json.js';

import { isAllowedGifMediaUrl, proxiedGif, type GifResult } from './providers';

const storageKey = 'sable.composer.favoriteGifs';
const recentKey = 'sable.composer.recentGifs';
const limit = 64;
const recentLimit = 32;

/* Re-checked: anything on the origin can write this store. */
const MediaUrlSchema = v.pipe(v.string(), v.check(isAllowedGifMediaUrl));
const CountSchema = v.fallback(v.pipe(v.number(), v.safeInteger(), v.minValue(0)), 0);
const GifSchema = v.pipe(
  v.object({
    id: v.fallback(v.string(), ''),
    title: v.fallback(v.string(), 'GIF'),
    mediaUrl: MediaUrlSchema,
    previewUrl: v.fallback(v.nullable(MediaUrlSchema), null),
    width: CountSchema,
    height: CountSchema,
    size: CountSchema,
    mimetype: v.fallback(v.string(), 'image/gif'),
  }),
  v.transform((gif): GifResult => ({ ...gif, previewUrl: gif.previewUrl ?? gif.mediaUrl }))
);
const FavoritesSchema = v.fallback(lenientArray(GifSchema), () => []);

export function parseFavorites(value: unknown): GifResult[] {
  return v.parse(FavoritesSchema, value);
}

function load(key: string): GifResult[] {
  return readJson(key, parseFavorites, []);
}

const state = $state<{ gifs: GifResult[]; recent: GifResult[] }>({
  gifs: load(storageKey),
  recent: load(recentKey),
});

export function favoriteGifs(): GifResult[] {
  return state.gifs;
}

function sameGif(a: GifResult, b: GifResult): boolean {
  if (a.mediaUrl === b.mediaUrl) return true;
  const key = proxiedGif(a, 'identity')?.mxcUrl;
  return key !== undefined && key === proxiedGif(b, 'identity')?.mxcUrl;
}

export function isFavorite(gifs: readonly GifResult[], gif: GifResult): boolean {
  return gifs.some((entry) => sameGif(entry, gif));
}

export function recentGifs(): GifResult[] {
  return state.recent;
}

export function rememberGif(gif: GifResult): void {
  writeRecent([gif, ...state.recent.filter((entry) => entry.mediaUrl !== gif.mediaUrl)]);
}

export function adoptRecentGifs(gifs: readonly GifResult[]): void {
  writeRecent(gifs);
}

function writeRecent(gifs: readonly GifResult[]): void {
  state.recent = gifs.slice(0, recentLimit);
  writeJson(recentKey, state.recent);
}

export function toggleFavorite(gif: GifResult): void {
  const without = state.gifs.filter((entry) => !sameGif(entry, gif));
  write(without.length === state.gifs.length ? [gif, ...without] : without);
}

export function adoptFavorites(gifs: readonly GifResult[]): void {
  write(gifs);
}

function write(gifs: readonly GifResult[]): void {
  state.gifs = gifs.slice(0, limit);
  writeJson(storageKey, state.gifs);
}
