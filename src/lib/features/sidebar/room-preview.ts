import type { PreviewEmote, RoomListItemView } from '#src/generated/protocol';
import { i18n } from '#lib/i18n.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

export interface RoomPreview {
  sender: string | null;
  text: string;
  emotes: readonly PreviewEmote[];
}

const PREVIEW_LABELS = {
  image: 'nav.previewImage',
  video: 'nav.previewVideo',
  audio: 'nav.previewAudio',
  voice: 'nav.previewVoice',
  file: 'nav.previewFile',
  sticker: 'nav.previewSticker',
  location: 'nav.previewLocation',
  poll: 'nav.previewPoll',
} as const;

export function dmPeerId(room: RoomListItemView, own: string | undefined): string | null {
  if (!own) return null;
  const peers = room.direct_targets.filter((target) => target !== own);
  return peers.length === 1 ? peers[0] : null;
}

export function messagePreview(room: RoomListItemView): RoomPreview | null {
  const mode = preferences.messagePreviews;
  const shown = room.is_direct
    ? mode === 'direct' || mode === 'all'
    : mode === 'rooms' || mode === 'all';
  const event = room.latest_event;
  if (!shown || !event) return null;
  let text = event.body;
  if (event.kind !== 'text') {
    const label = i18n.t(PREVIEW_LABELS[event.kind]);
    text = text ? i18n.t('nav.previewCaption', { label, caption: text }) : label;
  }
  if (!text) return null;
  const sender = event.own ? i18n.t('nav.previewYou') : event.sender_label;
  return { sender, text, emotes: event.emotes };
}
