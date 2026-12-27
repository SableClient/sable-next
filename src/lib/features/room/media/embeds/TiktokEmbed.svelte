<script lang="ts">
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';

  import { useCoreClient } from '#lib/core/context.js';
  import { embedLink } from '#lib/model/model.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';

  import { i18n } from '#lib/i18n.js';

  import LinkPreviewCard from '../LinkPreviewCard.svelte';

  import { loadLinkEmbed } from './link-embed';
  import { tiktokPlayerUrl } from './players';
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
  let playing = $derived.by(() => {
    void url;
    return false;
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
  <div class={['tiktok-embed', { compact: preferences.compactEmbeds && !playing }]}>
    <a class="tiktok-header" href={url} target="_blank" rel="external noopener noreferrer">
      <span class="tiktok-site">TikTok</span>
      <span class="tiktok-title" dir="auto">{title}</span>
    </a>
    <div class="tiktok-player">
      {#if playing}
        <iframe
          src={tiktokPlayerUrl(post.id)}
          {title}
          allow="autoplay; fullscreen"
          referrerpolicy="strict-origin-when-cross-origin"
        ></iframe>
      {:else}
        <button
          type="button"
          class="tiktok-poster"
          aria-label={i18n.t('timeline.playVideo', { name: title })}
          onclick={() => (playing = true)}
        >
          <span class="tiktok-play" aria-hidden="true"><PlayIcon /></span>
        </button>
      {/if}
    </div>
  </div>
{:else if !short || resolved === null}
  <LinkPreviewCard {url} {encrypted} {bundled} />
{/if}

<style>
  .tiktok-embed {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    color: var(--surface-on-container);
    display: flex;
    flex-direction: column;
    margin-top: var(--space-100);
    max-width: min(var(--timeline-media-max), 100%);
    overflow: hidden;
    width: 20rem;
  }

  .tiktok-header {
    color: inherit;
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    padding: var(--space-200) var(--space-250);
    text-decoration: none;
  }

  .tiktok-site {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    text-transform: uppercase;
  }

  .tiktok-title {
    font-weight: var(--font-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tiktok-header:hover .tiktok-title {
    text-decoration: underline;
  }

  .tiktok-player {
    aspect-ratio: 9 / 16;
    background: var(--surface-var-container);
    position: relative;
    width: 100%;
  }

  .tiktok-player iframe,
  .tiktok-poster {
    border: 0;
    height: 100%;
    inset: 0;
    position: absolute;
    width: 100%;
  }

  .tiktok-poster {
    background: none;
    cursor: pointer;
    padding: 0;
  }

  .tiktok-play {
    align-items: center;
    background: var(--surface-container);
    border-radius: 50%;
    box-shadow: var(--shadow-float);
    color: var(--surface-on-container);
    display: flex;
    /* stylelint-disable-next-line csstools/use-logical -- centred, so the same in both directions */
    left: 50%;
    padding: var(--space-200);
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
  }

  .tiktok-play :global(svg) {
    height: var(--icon-size-medium);
    width: var(--icon-size-medium);
  }

  .compact .tiktok-play {
    padding: var(--space-100);
  }

  .tiktok-poster:hover .tiktok-play,
  .tiktok-poster:focus-visible .tiktok-play {
    background: var(--primary-main);
    color: var(--primary-on-main);
  }

  .tiktok-embed.compact {
    align-items: center;
    flex-direction: row-reverse;
  }

  .compact .tiktok-header {
    flex: 1;
    min-width: 0;
  }

  .compact .tiktok-player {
    aspect-ratio: 1;
    border-radius: var(--radius);
    flex: 0 0 3rem;
    margin: var(--space-200);
  }
</style>
