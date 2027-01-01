<script lang="ts">
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';

  import type { LinkEmbedView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { embedLink } from '#lib/model/model.js';

  import { i18n } from '#lib/i18n.js';

  import MediaImage from '#lib/ui/MediaImage.svelte';

  import LinkPreviewCard from '../LinkPreviewCard.svelte';

  import { loadLinkEmbed } from './link-embed';
  import { youtubePlayerUrl } from './players';
  import PlayerEmbed from './PlayerEmbed.svelte';
  import type { EmbedProps } from './providers';

  let { url, encrypted, bundled = null, tunnel }: EmbedProps = $props();
  const core = useCoreClient();
  let link = $derived(embedLink(url));
  let video = $derived(link?.provider === 'youtube' ? link : null);
  let details = $state<LinkEmbedView | null | undefined>(undefined);
  let title = $derived(details?.title ?? 'YouTube');

  $effect(() => {
    details = undefined;

    let cancelled = false;
    void loadLinkEmbed(core.rpc.messages, url, tunnel).then((result) => {
      if (!cancelled) details = result;
    });
    return () => {
      cancelled = true;
    };
  });
</script>

{#if video && details}
  <PlayerEmbed
    {url}
    site={details.author ?? 'YouTube'}
    {title}
    tooltip={title}
    action={i18n.t('timeline.playVideo', { name: title })}
    icon={PlayIcon}
    ratio="16 / 9"
    wide
  >
    {#snippet poster()}
      {#if details?.thumbnail && tunnel}
        <MediaImage source={details.thumbnail} alt="" width={400} height={225} />
      {:else if details?.thumbnail}
        <img src={details.thumbnail} alt="" loading="lazy" />
      {/if}
    {/snippet}
    {#snippet player()}
      <svelte:boundary>
        {const src = $derived(await youtubePlayerUrl(video.id, video.start))}
        <iframe
          {src}
          {title}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          referrerpolicy="strict-origin-when-cross-origin"
          allowfullscreen
        ></iframe>

        {#snippet pending()}{/snippet}
      </svelte:boundary>
    {/snippet}
  </PlayerEmbed>
{:else if !video || details === null}
  <LinkPreviewCard {url} {encrypted} {bundled} />
{/if}
