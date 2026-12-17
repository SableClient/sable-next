<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import ResponsivePopover from '#lib/ui/primitives/ResponsivePopover.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';

  import { CALL_REACTIONS, type CallReaction } from './call-reactions';
  import type { CallSession } from './call-session.svelte.js';
  import type { CustomReaction } from './custom-reactions.svelte';

  interface Props {
    open?: boolean;
    anchor: HTMLElement | null;
    session: CallSession;
  }

  let { open = $bindable(false), anchor, session }: Props = $props();

  async function react(reaction: CallReaction | CustomReaction): Promise<void> {
    open = false;
    try {
      await session.sendReaction(reaction);
    } catch (error) {
      console.warn('[sable call] reaction not sent', error);
      toasts.error(i18n.t('call.reactionFailed'));
    }
  }
</script>

<ResponsivePopover
  bind:open
  {anchor}
  side="top"
  align="center"
  class="call-reaction-picker"
  label={i18n.t('call.reactions')}
  closeLabel={i18n.t('common.dismiss')}
>
  <ul class="reactions">
    {#each CALL_REACTIONS as reaction (reaction.name)}
      <li>
        <button
          type="button"
          class="reaction"
          aria-label={i18n.t('call.react', { name: reaction.name })}
          disabled={session.ownReactionActive}
          onclick={() => void react(reaction)}
        >
          {reaction.emoji}
        </button>
      </li>
    {/each}
    {#each session.customReactions.list as reaction (reaction.url)}
      <li>
        <button
          type="button"
          class="reaction"
          title={reaction.name}
          aria-label={i18n.t('call.react', { name: reaction.name })}
          disabled={session.ownReactionActive}
          onclick={() => void react(reaction)}
        >
          {reaction.emoji}
        </button>
      </li>
    {/each}
  </ul>
</ResponsivePopover>

<style>
  :global(.responsive-popover.call-reaction-picker) {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    color: var(--surface-on-container);
    width: auto;
  }

  .reactions {
    display: grid;
    gap: var(--space-100);
    grid-template-columns: repeat(6, 1fr);
    list-style: none;
    margin: 0;
    padding: var(--space-200);
  }

  .reaction {
    background: none;
    border: 0;
    border-radius: var(--radii-300);
    cursor: pointer;
    font-size: var(--font-size-display);
    line-height: 1;
    padding: var(--space-150);
  }

  .reaction:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .reaction:focus-visible,
  .reaction:hover:not(:disabled) {
    background: var(--surface-container-hover);
  }
</style>
