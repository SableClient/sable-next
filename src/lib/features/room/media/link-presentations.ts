import type { Component } from 'svelte';

import type { UrlPreviewView } from '#src/generated/protocol';

import { embedLink } from '#lib/model/model.js';

import PostLinkPreview from './PostLinkPreview.svelte';
import YoutubeLinkPreview from './YoutubeLinkPreview.svelte';

export interface LinkPresentationProps {
  url: string;
  preview: UrlPreviewView;
  mediaHidden: boolean;
  tunnel: boolean;
}

type LinkPresentation = Component<LinkPresentationProps>;

interface LinkPresentationProvider {
  matches: (url: string, preview: UrlPreviewView) => boolean;
  component: LinkPresentation;
}

const PROVIDERS: LinkPresentationProvider[] = [
  {
    matches: (_url, preview) => preview.post !== null,
    component: PostLinkPreview,
  },
  {
    matches: (url) => embedLink(url)?.provider === 'youtube',
    component: YoutubeLinkPreview,
  },
];

export function findLinkPresentation(
  url: string,
  preview: UrlPreviewView
): LinkPresentation | null {
  return PROVIDERS.find((provider) => provider.matches(url, preview))?.component ?? null;
}
