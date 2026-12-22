<script lang="ts">
  import IconContext from 'phosphor-svelte/lib/IconContext';

  import { i18n } from '#lib/i18n.js';
  import BottomSheet from '#lib/ui/primitives/BottomSheet.svelte';
  import '#lib/ui/primitives/menu.css';

  import MessageQuickReactions from './MessageQuickReactions.svelte';
  import { messageMenuRows, type MessageActions } from './message-menu-items';

  type Props = MessageActions & {
    open?: boolean;
    preview?: string | null;
  };

  let {
    open = $bindable(false),
    preview = null,
    roomId,
    linkDestination,
    ...actions
  }: Props = $props();
  let rows = $derived(messageMenuRows(actions));

  function run(action: () => void): void {
    open = false;
    action();
  }

  function react(emoji: string): void {
    open = false;
    actions.onReact?.(emoji);
  }

  function addReaction(): void {
    open = false;
    actions.onAddReaction?.();
  }
</script>

<BottomSheet
  bind:open
  label={i18n.t('timeline.moreActions')}
  closeLabel={i18n.t('timeline.closeMenu')}
>
  {#if preview}
    <p class="sheet-source">{preview}</p>
  {/if}
  {#if linkDestination}
    <p class="sheet-source sheet-link-destination">
      {i18n.t('timeline.linkDestination')}: <bdi dir="ltr">{linkDestination}</bdi>
    </p>
  {/if}
  {#if preview || linkDestination}
    <div class="sheet-line"></div>
  {/if}
  <IconContext values={{ 'aria-hidden': 'true' }}>
    {#if actions.onReact}
      <MessageQuickReactions
        count={8}
        onReact={react}
        onAdd={actions.onAddReaction ? addReaction : undefined}
        divider={rows.length > 0}
        {roomId}
        roomy
      />
    {/if}
    <div class="sheet-list">
      {#each rows as row (row.key)}
        {const RowIcon = $derived(row.icon)}
        {#if row.separated}<div class="sheet-line"></div>{/if}
        <button
          type="button"
          class={['menu-item menu-item-trailing-icon', row.destructive && 'menu-item-destructive']}
          onclick={() => {
            run(row.run);
          }}
        >
          <RowIcon class={row.mirrored ? 'mirror-rtl' : undefined} />
          <span>{i18n.t(row.label)}</span>
        </button>
      {/each}
    </div>
  </IconContext>
</BottomSheet>

<style>
  .sheet-source {
    color: var(--surface-var-on-container);
    flex-shrink: 0;
    font-size: var(--font-size-small);
    margin: 0 0 var(--space-200);
    overflow: hidden;
    padding: 0 var(--space-400);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sheet-line {
    background: var(--surface-container-line);
    block-size: var(--border-width);
    flex-shrink: 0;
  }

  .sheet-link-destination {
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .sheet-list {
    display: grid;
  }

  .sheet-list :global(.menu-item) {
    --menu-item-height: var(--control-height-400);
    --menu-item-padding: var(--space-400);
    --menu-item-radius: var(--radii-300);

    font-size: var(--font-size-label);
  }
</style>
