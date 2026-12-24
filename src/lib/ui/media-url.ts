import QuickLRU from 'quick-lru';

import { CoreError, isCoreError, type MediaUrl } from '#src/transport';
import { mediaFailureHold } from '#lib/ui/media-retry.js';
import { imageMime, mediaMime } from '#lib/media-signatures.js';
import { imageIsAnimated } from '#lib/model/model.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CoreMedia } from '#lib/core/media.svelte.js';

/* Not `SvelteMap`: callers read the cache from inside an effect, so a reactive
   miss re-runs every waiting media element each time any other one resolves. */
type CachedMediaUrl = {
  url: string;
  bytes: number;
  ratio: number | undefined;
  type: string;
  animated: boolean | null;
};

const objectUrls = new Map<string, CachedMediaUrl>();
const pending = new Map<string, Promise<string>>();
const holds = new Map<string, number>();
const displaced = new Map<string, string[]>();
const MAX_OBJECT_URLS = 512;
const MAX_OBJECT_URL_BYTES = 32 * 1024 * 1024;
/* Firefox parses SVG on the main thread, in quadratic time for embedded images. */
const MAX_INLINE_SVG_BYTES = 1024 * 1024;
const MAX_MEDIA_METADATA = 512;
const MEDIA_FAILURE_MEMORY_MS = 30 * 60_000;
/* Failures expire at `until`; `Unavailable` covers a blip as well as a 404. */
const failures = new QuickLRU<string, { count: number; until: number }>({
  maxSize: MAX_MEDIA_METADATA,
  maxAge: MEDIA_FAILURE_MEMORY_MS,
});
/* Not cleared by a retry: the core already knows the server is failing. */
const refused = new QuickLRU<string, number>({ maxSize: MAX_MEDIA_METADATA });
const missing = new QuickLRU<string, true>({
  maxSize: MAX_MEDIA_METADATA,
  maxAge: MEDIA_FAILURE_MEMORY_MS,
});
const displayFailures = new QuickLRU<string, number>({ maxSize: MAX_MEDIA_METADATA });
const DISPLAY_RECOVERY_STEPS = 2;
const aspectRatios = new QuickLRU<string, number>({ maxSize: MAX_MEDIA_METADATA });
let evictQueued = false;
let servedUrls = 0;

function recordFailure(key: string): void {
  const count = (failures.get(key)?.count ?? 0) + 1;
  failures.set(key, { count, until: Date.now() + mediaFailureHold(count) });
}

function isHeld(key: string): boolean {
  const failure = failures.get(key);
  return failure !== undefined && Date.now() < failure.until;
}

function cacheKey(
  accountId: string | undefined,
  source: string,
  width: number,
  height: number
): string {
  if (isEncryptedMedia(source) || width === 0 || height === 0) {
    width = 0;
    height = 0;
  }
  return `${accountId ?? ''}:${source}:${String(width)}:${String(height)}`;
}

export { imageMime } from '#lib/media-signatures.js';

const ANIMATABLE_IMAGES = new Set([
  'image/gif',
  'image/png',
  'image/apng',
  'image/webp',
  'image/avif',
]);
/* Checking copies the file into the model's memory, which never shrinks. */
const ANIMATION_CHECK_MAX_BYTES = 16 * 1024 * 1024;

export function mayAnimate(type: string): boolean {
  return ANIMATABLE_IMAGES.has(type);
}

/** Null when the type cannot animate or the file is too large to check. */
export function animatedImage(type: string, bytes: Uint8Array): boolean | null {
  if (!mayAnimate(type) || bytes.length > ANIMATION_CHECK_MAX_BYTES) return null;
  return imageIsAnimated(bytes);
}

function blobType(mime: string | null | undefined, bytes: Uint8Array): string {
  if (mime && mime !== 'application/octet-stream') return mime;
  return mediaMime(bytes) ?? '';
}

async function decodableHeic(blob: Blob): Promise<Blob> {
  try {
    (await createImageBitmap(blob)).close();
    return blob;
  } catch {
    try {
      const { heicTo } = await import('heic-to/csp');
      return await heicTo({ blob, type: 'image/jpeg', quality: 0.92 });
    } catch (error) {
      console.debug('[sable media] the heic could not be decoded', error);
      return blob;
    }
  }
}

function measure(key: string, type: string, blob: Blob): Promise<void> | null {
  // An empty type is a sniffer miss: encrypted attachments often carry no mime.
  const worthDecoding = type === '' || type.startsWith('image/');
  if (!worthDecoding || aspectRatios.has(key) || typeof createImageBitmap !== 'function') {
    return null;
  }
  return createImageBitmap(blob, { imageOrientation: 'from-image' })
    .then((bitmap) => {
      if (bitmap.width > 0 && bitmap.height > 0) {
        aspectRatios.set(key, bitmap.width / bitmap.height);
      }
      bitmap.close();
    })
    .catch((error: unknown) => {
      console.debug('[sable media] the aspect ratio could not be measured', error);
    });
}

export function mediaAspectRatio(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): number | null {
  const key = cacheKey(core.session?.account_id, source, width, height);
  return objectUrls.get(key)?.ratio ?? aspectRatios.get(key) ?? null;
}

/* Only media nobody displays counts against the budget: charging the mounted rows too would evict everything that scrolls away in a media-heavy room. */
function evict(published?: string): void {
  let retained = 0;
  let retainedBytes = 0;
  for (const [key, cached] of objectUrls) {
    if (holds.has(key)) continue;
    retained += 1;
    retainedBytes += cached.bytes;
  }
  for (const [oldestKey, oldest] of objectUrls) {
    if (retained <= MAX_OBJECT_URLS && retainedBytes <= MAX_OBJECT_URL_BYTES) break;
    if (oldestKey === published || holds.has(oldestKey)) continue;
    URL.revokeObjectURL(oldest.url);
    objectUrls.delete(oldestKey);
    retained -= 1;
    retainedBytes -= oldest.bytes;
  }
}

function evictSoon(): void {
  if (evictQueued) return;
  evictQueued = true;
  queueMicrotask(() => {
    evictQueued = false;
    evict();
  });
}

export function holdMediaUrl(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): () => void {
  const key = cacheKey(core.session?.account_id, source, width, height);
  holds.set(key, (holds.get(key) ?? 0) + 1);
  const cached = objectUrls.get(key);
  if (cached !== undefined) {
    // Re-inserted so the map's own order is the eviction order.
    objectUrls.delete(key);
    objectUrls.set(key, cached);
  }
  return () => {
    const remaining = (holds.get(key) ?? 1) - 1;
    if (remaining > 0) {
      holds.set(key, remaining);
      return;
    }
    holds.delete(key);
    for (const url of displaced.get(key) ?? []) URL.revokeObjectURL(url);
    displaced.delete(key);
    evictSoon();
  };
}

export function isEncryptedMedia(source: string): boolean {
  return source.startsWith('{');
}

/** Lets a caller paint a known source without waiting a frame for a microtask. */
export function cachedMediaUrl(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): string | undefined {
  return objectUrls.get(cacheKey(core.session?.account_id, source, width, height))?.url;
}

export function cachedMediaAnimated(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): boolean | null | undefined {
  return objectUrls.get(cacheKey(core.session?.account_id, source, width, height))?.animated;
}

export function cachedMediaType(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): string | undefined {
  return objectUrls.get(cacheKey(core.session?.account_id, source, width, height))?.type;
}

export function isOversizedSvg(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): boolean {
  const cached = objectUrls.get(cacheKey(core.session?.account_id, source, width, height));
  return (
    cached !== undefined &&
    cached.type.startsWith('image/svg+xml') &&
    cached.bytes > MAX_INLINE_SVG_BYTES
  );
}

export function discardMediaUrl(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number,
  url: string
): void {
  const key = cacheKey(core.session?.account_id, source, width, height);
  if (dropObjectUrl(key, url)) recordFailure(key);
}

function dropObjectUrl(key: string, url: string): boolean {
  const cached = objectUrls.get(key);
  if (cached?.url !== url) return false;
  URL.revokeObjectURL(cached.url);
  objectUrls.delete(key);
  return true;
}

export function mediaUrlShown(
  core: Pick<CoreClient, 'session'>,
  source: string,
  width: number,
  height: number
): void {
  displayFailures.delete(cacheKey(core.session?.account_id, source, width, height));
}

export function recoverMediaUrl(
  core: MediaFetcher & { media: Pick<CoreMedia, 'forgetMedia'> },
  source: string,
  width: number,
  height: number,
  url: string,
  mime?: string | null
): Promise<string> | null {
  const key = cacheKey(core.session?.account_id, source, width, height);
  const current = objectUrls.get(key)?.url;
  if (current !== undefined && current !== url) return Promise.resolve(current);
  const joined = pending.get(key);
  if (joined !== undefined) return joined;
  const step = displayFailures.get(key) ?? 0;
  if (step >= DISPLAY_RECOVERY_STEPS) return null;
  displayFailures.set(key, step + 1);
  dropObjectUrl(key, url);
  if (step === 0) return loadMediaUrl(core, source, width, height, mime);
  const request = core.media
    .forgetMedia(source)
    .then(() => {
      pending.delete(key);
      return loadMediaUrl(core, source, width, height, mime);
    })
    .finally(() => {
      if (pending.get(key) === request) pending.delete(key);
    });
  pending.set(key, request);
  return request;
}

/* HEIC goes through the blob path, which converts it where the web view cannot decode it. */
function servableByUrl(mime: string | null | undefined): boolean {
  return !mime || mime === 'application/octet-stream' || displayableByUrl(mime);
}

function displayableByUrl(mime: string): boolean {
  return mime.startsWith('image/') && mime !== 'image/heic';
}

function publish(key: string, cached: CachedMediaUrl): string {
  const previous = objectUrls.get(key);
  if (previous !== undefined) {
    if (holds.has(key)) displaced.set(key, [...(displaced.get(key) ?? []), previous.url]);
    else URL.revokeObjectURL(previous.url);
  }
  objectUrls.set(key, cached);
  failures.delete(key);
  evict(key);
  return cached.url;
}

function fetchBlobUrl(
  core: MediaFetcher,
  key: string,
  source: string,
  width: number,
  height: number,
  mime: string | null | undefined
): Promise<string> {
  return core.media
    .fetchMedia(source, width, height)
    .then(async (bytes) => {
      const fetched = new Blob([bytes], { type: blobType(mime, bytes) });
      const heic = imageMime(bytes) === 'image/heic';
      return { bytes, blob: heic ? await decodableHeic(fetched) : fetched };
    })
    .then(({ bytes, blob }) => {
      const type = blob.type;
      const publishBlob = (): string =>
        publish(key, {
          url: URL.createObjectURL(blob),
          bytes: blob.size,
          ratio: aspectRatios.get(key),
          type,
          animated: animatedImage(type, bytes),
        });
      const measuring = measure(key, type, blob);
      return measuring === null ? publishBlob() : measuring.then(publishBlob);
    });
}

function publishServed(key: string, media: MediaUrl): Promise<string> | string {
  servedUrls += 1;
  const url = `${media.url}?v=${String(servedUrls)}`;
  const publishUrl = (): string =>
    publish(key, {
      url,
      bytes: 0,
      ratio: aspectRatios.get(key),
      type: media.mime,
      animated: media.animated,
    });
  const measuring = measureUrl(key, url);
  return measuring === null ? publishUrl() : measuring.then(publishUrl);
}

/* Same CORS mode as the `<img>`, so the web view decodes the file once for both. */
function measureUrl(key: string, url: string): Promise<void> | null {
  if (aspectRatios.has(key) || typeof Image !== 'function') return null;
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  return image
    .decode()
    .then(() => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        aspectRatios.set(key, image.naturalWidth / image.naturalHeight);
      }
    })
    .catch((error: unknown) => {
      console.debug('[sable media] the aspect ratio could not be measured', error);
    });
}

/**
 * Fetches media through the core, since the access token stays there, and shares one URL per source and size: one the native shell serves, else an object URL.
 */
export type MediaFetcher = Pick<CoreClient, 'session'> & {
  media: Pick<CoreMedia, 'fetchMedia'> & Partial<Pick<CoreMedia, 'mediaUrl'>>;
};

export function loadMediaUrl(
  core: MediaFetcher,
  source: string,
  width: number,
  height: number,
  mime?: string | null
): Promise<string> {
  const key = cacheKey(core.session?.account_id, source, width, height);
  if (missing.has(key)) return Promise.reject(new CoreError({ code: 'media_not_found' }));
  const refusedUntil = refused.get(key);
  if (refusedUntil !== undefined) {
    return Promise.reject(
      new CoreError({
        code: 'media_server_unavailable',
        retry_after_ms: Math.max(0, refusedUntil - Date.now()),
      })
    );
  }
  if (isHeld(key)) return Promise.reject(new Error('Media unavailable'));
  const joined = pending.get(key);
  if (joined !== undefined) return joined;
  const served = servableByUrl(mime)
    ? core.media.mediaUrl?.(source, width, height, mime ?? undefined)
    : null;
  const request = (
    served
      ? served.then((media) =>
          displayableByUrl(media.mime)
            ? publishServed(key, media)
            : fetchBlobUrl(core, key, source, width, height, mime)
        )
      : fetchBlobUrl(core, key, source, width, height, mime)
  ).finally(() => {
    pending.delete(key);
  });
  pending.set(key, request);
  void request.catch((error: unknown) => {
    if (isCoreError(error, 'media_server_unavailable')) {
      refused.set(key, Date.now() + error.detail.retry_after_ms, {
        maxAge: error.detail.retry_after_ms,
      });
      return;
    }
    if (isCoreError(error, 'media_not_found')) {
      missing.set(key, true);
      return;
    }
    recordFailure(key);
  });
  return request;
}

export function retryMediaUrl(
  core: MediaFetcher,
  source: string,
  width: number,
  height: number,
  mime?: string | null
): Promise<string> {
  const prefix = `${core.session?.account_id ?? ''}:${source}:`;
  for (const key of [...failures.keys()]) {
    if (key.startsWith(prefix)) failures.delete(key);
  }
  for (const key of [...missing.keys()]) {
    if (key.startsWith(prefix)) missing.delete(key);
  }
  for (const key of [...displayFailures.keys()]) {
    if (key.startsWith(prefix)) displayFailures.delete(key);
  }
  return loadMediaUrl(core, source, width, height, mime);
}
