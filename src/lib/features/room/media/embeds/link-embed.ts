import QuickLRU from 'quick-lru';

import { embedService } from '#lib/config/embed-service.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import type { LinkEmbedView, Rpc } from '#src/generated/protocol';

const embeds = new QuickLRU<string, Promise<LinkEmbedView | null>>({ maxSize: 256 });

export async function loadLinkEmbed(
  messages: Pick<Rpc['messages'], 'linkEmbed'>,
  url: string,
  tunnel: boolean
): Promise<LinkEmbedView | null> {
  const dearrow = preferences.useDearrow
    ? {
        fallback: preferences.dearrowThumbnailFallback,
        frame: preferences.youtubeThumbnailPosition,
      }
    : null;
  const service = await embedService();
  if (service === null) return null;

  const params = { url, service, tunnel, dearrow };
  const key = JSON.stringify(params);
  const cached = embeds.get(key);
  if (cached) return cached;
  const request = messages.linkEmbed(params).catch((error: unknown) => {
    console.warn('[sable link embed] unavailable', url, error);
    embeds.delete(key);
    return null;
  });
  embeds.set(key, request);
  return request;
}
