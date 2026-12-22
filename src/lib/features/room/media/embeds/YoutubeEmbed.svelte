<script lang="ts">
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';

  import type { UrlPreviewView } from '#src/generated/protocol';
  import { preferences } from '#lib/settings/preferences.svelte.js';

  import { i18n } from '#lib/i18n.js';

  import LinkPreviewCard from '../LinkPreviewCard.svelte';

  import { loadDetails, parseYoutubeLink, youtubePlayerUrl, type YoutubeEmbed } from './youtube';

  interface Props {
    url: string;
    encrypted: boolean | null;
    bundled?: UrlPreviewView | null;
  }

  let { url, encrypted, bundled = null }: Props = $props();
  let video = $derived(parseYoutubeLink(url));
  let details = $state<YoutubeEmbed | null | undefined>(undefined);
  let playing = $state(false);

  $effect(() => {
    const id = video?.id;
    details = undefined;
    playing = false;
    if (id === undefined) return;

    let cancelled = false;
    void loadDetails(
      id,
      preferences.useDearrow,
      preferences.dearrowThumbnailFallback,
      preferences.youtubeThumbnailPosition
    ).then((result) => {
      if (!cancelled) details = result;
    });
    return () => {
      cancelled = true;
    };
  });
</script>

{#if video && details}
  <div class={['youtube-embed', { compact: preferences.compactEmbeds && !playing }]}>
    <a class="youtube-header" href={url} target="_blank" rel="external noopener noreferrer">
      <span class="youtube-site">{details.author ?? 'YouTube'}</span>
      <span class="youtube-title" dir="auto" title={details.title}>{details.title}</span>
    </a>
    <div class="youtube-player">
      {#if playing}
        <svelte:boundary>
          {const src = $derived(await youtubePlayerUrl(video))}
          <iframe
            {src}
            title={details.title}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            referrerpolicy="strict-origin-when-cross-origin"
            allowfullscreen
          ></iframe>

          {#snippet pending()}{/snippet}
        </svelte:boundary>
      {:else}
        <button
          type="button"
          class="youtube-poster"
          aria-label={i18n.t('timeline.playVideo', { name: details.title })}
          onclick={() => (playing = true)}
        >
          <img src={details.thumbnailUrl} alt="" loading="lazy" />
          <span class="youtube-play" aria-hidden="true"><PlayIcon /></span>
        </button>
      {/if}
    </div>
  </div>
{:else if !video || details === null}
  <LinkPreviewCard {url} {encrypted} {bundled} />
{/if}

<style>
  .youtube-embed {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    color: var(--surface-on-container);
    display: flex;
    flex-direction: column;
    margin-top: var(--space-100);
    max-width: min(var(--timeline-media-max), 100%);
    overflow: hidden;
  }

  .youtube-header {
    color: inherit;
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    padding: var(--space-200) var(--space-250);
    text-decoration: none;
  }

  .youtube-site {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    text-transform: uppercase;
  }

  .youtube-title {
    font-weight: var(--font-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .youtube-header:hover .youtube-title {
    text-decoration: underline;
  }

  .youtube-player {
    aspect-ratio: 16 / 9;
    background: var(--surface-var-container);
    position: relative;
    width: 100%;
  }

  .youtube-player iframe,
  .youtube-poster {
    border: 0;
    height: 100%;
    inset: 0;
    position: absolute;
    width: 100%;
  }

  .youtube-poster {
    background: none;
    cursor: pointer;
    padding: 0;
  }

  .youtube-poster img {
    display: block;
    height: 100%;
    object-fit: cover;
    width: 100%;
  }

  .youtube-play {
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

  .youtube-play :global(svg) {
    height: var(--icon-size-medium);
    width: var(--icon-size-medium);
  }

  .compact .youtube-play {
    padding: var(--space-100);
  }

  .youtube-poster:hover .youtube-play,
  .youtube-poster:focus-visible .youtube-play {
    background: var(--primary-main);
    color: var(--primary-on-main);
  }

  .youtube-embed.compact {
    align-items: center;
    flex-direction: row-reverse;
  }

  .compact .youtube-header {
    flex: 1;
    min-width: 0;
  }

  .compact .youtube-player {
    aspect-ratio: 16 / 9;
    border-radius: var(--radius);
    flex: 0 0 8rem;
    margin: var(--space-200);
    overflow: hidden;
  }
</style>
