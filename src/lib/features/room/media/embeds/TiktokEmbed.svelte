<script lang="ts">
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';

  import { useCoreClient } from '#lib/core/context.js';
  import { embedLink } from '#lib/model/model.js';

  import { i18n } from '#lib/i18n.js';

  import LinkPreviewCard from '../LinkPreviewCard.svelte';

  import { loadLinkEmbed } from './link-embed';
  import { tiktokPlayerUrl } from './players';
  import PlayerEmbed from './PlayerEmbed.svelte';
  import type { EmbedProps } from './providers';

  let { url, encrypted, bundled = null, tunnel }: EmbedProps = $props();
  const core = useCoreClient();
  let short = $derived(embedLink(url)?.provider === 'tiktok_short');
  let resolved = $state<string | null | undefined>(undefined);
  let post = $derived.by(() => {
    const target = short ? resolved : url;
    const link = target ? embedLink(target) : null;
    return link?.provider === 'tiktok' ? link : null;
  });
  let title = $derived(post?.handle ?? 'TikTok');

  $effect(() => {
    resolved = undefined;
    if (!short) return;

    let cancelled = false;
    void loadLinkEmbed(core.rpc.messages, url, tunnel).then((embed) => {
      if (!cancelled) resolved = embed?.url ?? null;
    });
    return () => {
      cancelled = true;
    };
  });
</script>

{#if post}
  <PlayerEmbed
    {url}
    site="TikTok"
    {title}
    action={i18n.t('timeline.playVideo', { name: title })}
    icon={PlayIcon}
    ratio="9 / 16"
  >
    {#snippet player()}
      <iframe
        src={tiktokPlayerUrl(post.id)}
        {title}
        allow="autoplay; fullscreen"
        referrerpolicy="strict-origin-when-cross-origin"
      ></iframe>
    {/snippet}
  </PlayerEmbed>
{:else if !short || resolved === null}
  <LinkPreviewCard {url} {encrypted} {bundled} />
{/if}
