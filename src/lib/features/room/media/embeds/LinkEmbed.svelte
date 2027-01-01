<script lang="ts">
  import type { UrlPreviewView } from '#src/generated/protocol';

  import LinkPreviewCard from '../LinkPreviewCard.svelte';
  import { usesTunnel } from '#lib/rooms/link-preview-cache.js';
  import { hasRoomMediaPreviews, useRoomMediaPreviews } from '../room-media-previews.svelte.js';
  import { findEmbed } from './providers';

  interface Props {
    url: string;
    encrypted: boolean | null;
    bundled?: UrlPreviewView | null;
  }

  let { url, encrypted, bundled = null }: Props = $props();
  const roomMedia = hasRoomMediaPreviews() ? useRoomMediaPreviews() : null;
  let tunnel = $derived(usesTunnel(encrypted, roomMedia?.isPublic ?? false));
  let Embed = $derived(findEmbed(url, encrypted));
</script>

{#if Embed}
  <Embed {url} {encrypted} {bundled} {tunnel} />
{:else}
  <LinkPreviewCard {url} {encrypted} {bundled} />
{/if}
