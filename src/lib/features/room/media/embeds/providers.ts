import type { Component } from 'svelte';

import type { EmbedLinkView, UrlPreviewView } from '#src/generated/protocol';

import { embedLink } from '#lib/model/model.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import type { BooleanPreference } from '#lib/settings/registry.js';

import InstagramEmbed from './InstagramEmbed.svelte';
import TiktokEmbed from './TiktokEmbed.svelte';
import YoutubeEmbed from './YoutubeEmbed.svelte';

export interface EmbedProps {
  url: string;
  encrypted: boolean | null;
  bundled?: UrlPreviewView | null;
  tunnel: boolean;
}

export type EmbedComponent = Component<EmbedProps>;

interface EmbedProvider {
  preference: BooleanPreference;
  component: EmbedComponent;
}

const TIKTOK: EmbedProvider = { preference: 'tiktokEmbeds', component: TiktokEmbed };

const PROVIDERS: Record<EmbedLinkView['provider'], EmbedProvider> = {
  youtube: { preference: 'youtubeEmbeds', component: YoutubeEmbed },
  tiktok: TIKTOK,
  tiktok_short: TIKTOK,
  instagram: { preference: 'instagramEmbeds', component: InstagramEmbed },
};

export function findEmbed(url: string, encrypted: boolean | null): EmbedComponent | null {
  if (!preferences.clientEmbeds) return null;
  if (encrypted !== false && !preferences.encryptedClientEmbeds) return null;
  const link = embedLink(url);
  if (link === null) return null;
  const { preference, component } = PROVIDERS[link.provider];
  return preferences[preference] ? component : null;
}
