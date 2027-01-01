<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import ArrowDownIcon from 'phosphor-svelte/lib/ArrowDownIcon';
  import ArrowUDownLeftIcon from 'phosphor-svelte/lib/ArrowUDownLeftIcon';
  import AtIcon from 'phosphor-svelte/lib/AtIcon';

  import { i18n } from '#lib/i18n.js';
  import { MOTION_MS, motionMs } from '#lib/ui/motion.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import UnreadBadge from '#lib/ui/primitives/UnreadBadge.svelte';

  interface Props {
    element: HTMLElement | null;
    mentionCount: number;
    mentionLoading: boolean;
    down: boolean;
    returning: boolean;
    unreadCount: number;
    onMention: () => void;
    onDown: () => void;
  }

  let {
    element = $bindable(),
    mentionCount,
    mentionLoading,
    down,
    returning,
    unreadCount,
    onMention,
    onDown,
  }: Props = $props();
</script>

<div class="timeline-jumps" bind:this={element}>
  {#if mentionCount > 0}
    {const mentionLabel = $derived(
      i18n.t('timeline.jumpToMention', {
        count: mentionCount,
      })
    )}
    <div
      class="jump-to-mention-motion"
      in:fly={{ y: 4, duration: motionMs(200), easing: cubicOut }}
      out:fade={{ duration: motionMs(MOTION_MS.quick) }}
    >
      <Tooltip label={mentionLabel}>
        {#snippet trigger({ props })}
          <IconButton
            {...props}
            type="button"
            class="jump-to-mention"
            variant="secondary"
            size="medium"
            label={mentionLabel}
            aria-busy={mentionLoading}
            onclick={onMention}
          >
            {#if mentionLoading}<Spinner />{:else}<AtIcon />{/if}
          </IconButton>
        {/snippet}
      </Tooltip>
      <UnreadBadge
        class="mention-count"
        counts={{ unread: 0, highlight: mentionCount }}
        aria-hidden="true"
      />
    </div>
  {/if}
  <div class="jump-to-latest-slot">
    {#if down}
      {const jumpLabel = $derived(
        i18n.t(returning ? 'timeline.jumpBack' : 'timeline.jumpToLatest')
      )}
      <div
        class="jump-to-latest-motion"
        in:fly={{ y: 4, duration: motionMs(200), easing: cubicOut }}
        out:fade={{ duration: motionMs(MOTION_MS.quick) }}
      >
        <Tooltip label={jumpLabel}>
          {#snippet trigger({ props })}
            {#if !returning}
              <IconButton
                {...props}
                type="button"
                class="jump-to-latest"
                variant="secondary"
                size="medium"
                label={jumpLabel}
                onclick={onDown}
              >
                <ArrowDownIcon />
              </IconButton>
              {#if unreadCount > 0}
                <UnreadBadge
                  class="mention-count"
                  counts={{ unread: unreadCount, highlight: 0 }}
                  aria-hidden="true"
                />
              {/if}
            {:else}
              <Button
                {...props}
                type="button"
                class="jump-to-latest jump-back"
                variant="secondary"
                aria-label={jumpLabel}
                onclick={onDown}
              >
                <ArrowUDownLeftIcon class="mirror-rtl" aria-hidden="true" />
                {i18n.t('common.back')}
              </Button>
            {/if}
          {/snippet}
        </Tooltip>
      </div>
    {/if}
  </div>
</div>

<style>
  .timeline-jumps {
    align-items: center;
    inset-inline: 0;
    bottom: calc(var(--timeline-foot-height) + var(--space-200) + var(--composer-overlap, 0%));
    display: flex;
    gap: var(--space-200);
    margin-inline: auto;
    pointer-events: none;
    position: absolute;
    width: fit-content;
    z-index: 4;
  }

  .jump-to-mention-motion,
  .jump-to-latest-motion {
    backdrop-filter: var(--timeline-overlay-backdrop, none);
    background: var(--timeline-overlay-container, var(--surface-container));
    border-radius: var(--radii-pill);
    pointer-events: auto;
    position: relative;
  }

  /* Kept empty while the control is away so the mention control never moves. */
  .jump-to-latest-slot {
    display: flex;
    height: var(--timeline-indicator-size);
    min-width: var(--timeline-indicator-size);
  }

  .jump-to-latest-motion :global(.mention-count),
  .jump-to-mention-motion :global(.mention-count) {
    inset-block-start: calc(var(--space-100) * -1);
    inset-inline-end: calc(var(--space-100) * -1);
    position: absolute;
  }

  :global(button.jump-to-latest),
  :global(button.jump-to-mention) {
    --button-height: var(--timeline-indicator-size);
    --button-container: var(--surface-var-container);
    --button-container-hover: var(--surface-var-container-hover);
    --button-container-active: var(--surface-var-container-active);
    --button-line: var(--surface-var-container-line);
    --button-on-container: var(--surface-var-on-container);

    background-image: none;
    border-radius: 50%;
    box-shadow: var(--shadow-float);
  }

  :global(button.jump-to-latest:not(.jump-back)) {
    --button-container: var(--primary-container);
    --button-container-hover: var(--primary-container-hover);
    --button-container-active: var(--primary-container-active);
    --button-line: var(--primary-container-line);
    --button-on-container: var(--primary-on-container);
  }

  :global(button.btn.jump-back) {
    border-radius: var(--radii-pill);
    border-width: var(--border-width);
  }
</style>
