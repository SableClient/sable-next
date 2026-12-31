<script lang="ts">
  import InstagramLogoIcon from 'phosphor-svelte/lib/InstagramLogoIcon';

  import { embedLink } from '#lib/model/model.js';

  import { i18n } from '#lib/i18n.js';

  import LinkPreviewCard from '../LinkPreviewCard.svelte';

  import { instagramPlayerUrl } from './players';
  import PlayerEmbed from './PlayerEmbed.svelte';
  import type { EmbedProps } from './providers';

  let { url, encrypted, bundled = null }: EmbedProps = $props();
  let link = $derived(embedLink(url));
  let post = $derived(link?.provider === 'instagram' ? link : null);
</script>

{#if post}
  <PlayerEmbed
    {url}
    site="Instagram"
    title={post.reel ? 'Reel' : 'Post'}
    action={i18n.t('timeline.showEmbed', { name: 'Instagram' })}
    icon={InstagramLogoIcon}
    ratio={post.reel ? '9 / 16' : '4 / 5'}
  >
    {#snippet player()}
      <iframe
        src={instagramPlayerUrl(post.code, post.reel)}
        title="Instagram"
        allow="fullscreen"
        referrerpolicy="strict-origin-when-cross-origin"
      ></iframe>
    {/snippet}
  </PlayerEmbed>
{:else}
  <LinkPreviewCard {url} {encrypted} {bundled} />
{/if}
