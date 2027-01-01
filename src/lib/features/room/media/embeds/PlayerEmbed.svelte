<script lang="ts">
  import type { Component, Snippet } from 'svelte';

  import { preferences } from '#lib/settings/preferences.svelte.js';

  interface Props {
    url: string;
    site: string;
    title: string;
    tooltip?: string;
    action: string;
    icon: Component;
    ratio: string;
    wide?: boolean;
    poster?: Snippet;
    player: Snippet;
  }

  let {
    url,
    site,
    title,
    tooltip,
    action,
    icon: Icon,
    ratio,
    wide = false,
    poster,
    player,
  }: Props = $props();
  let playing = $derived.by(() => {
    void url;
    return false;
  });
</script>

<div class={['embed', { wide, compact: preferences.compactEmbeds && !playing }]}>
  <a class="header" href={url} target="_blank" rel="external noopener noreferrer">
    <span class="site">{site}</span>
    <span class="title" dir="auto" title={tooltip}>{title}</span>
  </a>
  <div class="player" style:--player-ratio={ratio}>
    {#if playing}
      {@render player()}
    {:else}
      <button type="button" class="poster" aria-label={action} onclick={() => (playing = true)}>
        {@render poster?.()}
        <span class="play" aria-hidden="true"><Icon /></span>
      </button>
    {/if}
  </div>
</div>

<style>
  .embed {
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

  .embed:not(.wide) {
    width: 20rem;
  }

  .header {
    color: inherit;
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    padding: var(--space-200) var(--space-250);
    text-decoration: none;
  }

  .site {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    text-transform: uppercase;
  }

  .title {
    font-weight: var(--font-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .header:hover .title {
    text-decoration: underline;
  }

  .player {
    aspect-ratio: var(--player-ratio);
    background: var(--surface-var-container);
    position: relative;
    width: 100%;
  }

  .player :global(iframe),
  .poster {
    border: 0;
    height: 100%;
    inset: 0;
    position: absolute;
    width: 100%;
  }

  .poster {
    background: none;
    cursor: pointer;
    padding: 0;
  }

  .poster :global(:is(img, .media-image)) {
    display: block;
    height: 100%;
    object-fit: cover;
    width: 100%;
  }

  .play {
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

  .play :global(svg) {
    height: var(--icon-size-medium);
    width: var(--icon-size-medium);
  }

  .compact .play {
    padding: var(--space-100);
  }

  .poster:hover .play,
  .poster:focus-visible .play {
    background: var(--primary-main);
    color: var(--primary-on-main);
  }

  .embed.compact {
    align-items: center;
    flex-direction: row-reverse;
  }

  .compact .header {
    flex: 1;
    min-width: 0;
  }

  .compact .player {
    aspect-ratio: 1;
    border-radius: var(--radius);
    flex: 0 0 3rem;
    margin: var(--space-200);
  }

  .compact.wide .player {
    aspect-ratio: var(--player-ratio);
    flex-basis: 8rem;
    overflow: hidden;
  }
</style>
