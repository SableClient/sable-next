<script lang="ts">
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';

  import { useCoreClient } from '#lib/core/context.js';
  import { roomPacks } from '#lib/emoji/room-packs.js';
  import { i18n } from '#lib/i18n.js';
  import { shortcodeFor } from '#lib/emoji/emoji.js';
  import { useRecentReactions } from '#lib/emoji/recents.svelte.js';
  import { quickReactions } from '#lib/model/model.js';
  import MediaImage from '#lib/ui/MediaImage.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import { isCustomReaction, reactionEmoteLabel } from './reaction-emote-label.js';

  interface Props {
    count: number;
    onReact: (emoji: string) => void;
    onAdd?: () => void;
    roomId?: string;
    roomy?: boolean;
    toolbar?: boolean;
    divider?: boolean;
  }

  let {
    count,
    onReact,
    onAdd,
    roomId,
    roomy = false,
    toolbar = false,
    divider = true,
  }: Props = $props();
  const core = useCoreClient();
  const history = useRecentReactions(core);
  let packs = $derived(roomId ? roomPacks(core, roomId).packs : []);
  let recents = $derived(quickReactions(history.current, count));
</script>

{#if recents.length > 0 || onAdd}
  <div
    class={['quick-strip', { roomy, toolbar }]}
    role="group"
    aria-label={i18n.t('timeline.addReaction')}
  >
    {#each recents as emoji (emoji)}
      {const custom = $derived(isCustomReaction(emoji))}
      {const label = $derived(
        custom
          ? reactionEmoteLabel(emoji, packs, i18n.t('timeline.customEmote'))
          : (shortcodeFor(emoji) ?? emoji)
      )}
      {#snippet reaction(props: Record<string, unknown>)}
        <button
          {...props}
          type="button"
          class="quick-reaction"
          aria-label={label}
          onclick={() => {
            onReact(emoji);
          }}
        >
          <span class={['quick-reaction-glyph', { custom }]}>
            {#if custom}
              <MediaImage
                class="quick-reaction-image"
                source={emoji}
                alt={label}
                width={64}
                height={64}
                original
                emoticon
              />
            {:else}
              {emoji}
            {/if}
          </span>
        </button>
      {/snippet}
      {#if toolbar}
        <Tooltip {label}>
          {#snippet trigger({ props })}
            {@render reaction(props)}
          {/snippet}
        </Tooltip>
      {:else}
        {@render reaction({})}
      {/if}
    {/each}
    {#if onAdd}
      <button
        type="button"
        class="quick-reaction quick-add"
        aria-label={i18n.t('timeline.addReaction')}
        onclick={onAdd}
      >
        <PlusIcon aria-hidden="true" />
      </button>
    {/if}
  </div>
  {#if divider}
    <div class="quick-line"></div>
  {/if}
{/if}

<style>
  .quick-strip {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    justify-content: center;
    min-width: 0;
    padding: var(--space-200);
  }

  .quick-reaction {
    align-items: center;
    background: var(--surface-var-container);
    border: 0;
    border-radius: var(--radii-pill);
    cursor: pointer;
    display: inline-block;
    font-size: var(--font-size-subheading);
    height: var(--control-height-300);
    justify-content: center;
    line-height: 1;
    max-width: 100%;
    min-width: var(--control-height-300);
    overflow: hidden;
    text-box: trim-both cap alphabetic;
    text-overflow: ellipsis;
    user-select: none;
    white-space: nowrap;
  }

  .quick-reaction:hover {
    background: var(--surface-var-container-hover);
  }

  .quick-add {
    display: inline-flex;
  }

  .quick-add :global(svg) {
    height: 1.125rem;
    width: 1.125rem;
  }

  .quick-strip.roomy .quick-add :global(svg) {
    height: 1.5rem;
    width: 1.5rem;
  }

  .quick-reaction :global(.quick-reaction-image) {
    display: block;
    height: 1.125rem;
    max-width: 9.375rem;
    object-fit: contain;
    width: calc(1.125rem * var(--media-ratio));
  }

  .quick-reaction:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .quick-strip.roomy .quick-reaction {
    height: var(--control-height-400);
    min-width: var(--control-height-400);
  }

  .quick-strip.roomy .quick-reaction :global(.quick-reaction-image) {
    height: 1.5rem;
    width: calc(1.5rem * var(--media-ratio));
  }

  .quick-strip.toolbar {
    display: contents;
  }

  .quick-strip.toolbar .quick-reaction {
    align-items: center;
    background: transparent;
    border-radius: var(--radius-inner);
    display: inline-flex;
    height: var(--control-height-300);
    justify-content: center;
    min-width: var(--control-height-300);
    padding-inline: calc((var(--control-height-300) - var(--icon-size-small)) / 2);
    text-box: normal;
  }

  .quick-strip.toolbar .quick-reaction :global(.quick-reaction-image) {
    height: var(--icon-size-small);
    width: calc(var(--icon-size-small) * var(--media-ratio));
  }

  .quick-strip.toolbar .quick-reaction:hover {
    background: var(--surface-container-hover);
  }

  .quick-reaction-glyph {
    display: inline-block;
  }

  .quick-reaction-glyph.custom {
    display: block;
  }

  .quick-strip.toolbar .quick-reaction-glyph {
    align-items: center;
    display: flex;
    font-size: var(--size-x100);
    height: var(--icon-size-small);
    justify-content: center;
    width: var(--icon-size-small);
  }

  .quick-strip.toolbar .quick-reaction-glyph.custom {
    width: auto;
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html:not([data-reduced-motion='on'])) .quick-strip.toolbar .quick-reaction-glyph {
      transition: scale var(--motion-fast) var(--motion-easing-standard);
    }

    :global(html:not([data-reduced-motion='on']))
      .quick-strip.toolbar
      .quick-reaction:is(:hover, :focus-visible)
      .quick-reaction-glyph {
      scale: 1.2;
    }
  }

  .quick-line {
    background: var(--surface-container-line);
    block-size: var(--border-width);
    margin: var(--space-100) 0;
  }
</style>
