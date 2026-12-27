import { embedService, embedServiceUrl } from '#lib/config/embed-service.js';

/** YouTube refuses to play on the origin the apps run on, so a page of the service holds the player. */
export async function youtubePlayerUrl(id: string, start: number | null): Promise<string> {
  const service = ['http:', 'https:'].includes(location.protocol) ? null : await embedService();
  const at: Record<string, string> = start === null ? {} : { start: String(start) };
  if (service !== null) return embedServiceUrl(service, 'embed/youtube', { v: id, ...at });
  const query = new URLSearchParams({ autoplay: '1', ...at });
  return `https://www.youtube-nocookie.com/embed/${id}?${query.toString()}`;
}

export function tiktokPlayerUrl(id: string): string {
  return `https://www.tiktok.com/player/v1/${id}?autoplay=1`;
}

export function instagramPlayerUrl(code: string, reel: boolean): string {
  return `https://www.instagram.com/${reel ? 'reel' : 'p'}/${code}/embed/`;
}
