<script lang="ts">
  import { currentDirection } from '#lib/language.svelte.js';
  import { ContextMenu } from 'bits-ui';
  import IconContext from 'phosphor-svelte/lib/IconContext';

  import { i18n } from '#lib/i18n.js';
  import '#lib/ui/primitives/menu.css';
  import { overlayLayer } from '#lib/ui/overlay-layer.js';
  import { collisionPadding } from '#lib/ui/titlebar-inset.svelte.js';

  import { messageMenuRows } from './message-menu-items';
  import type { OpenMessageMenu } from './message-menu-open.svelte.js';
  import MessageQuickReactions from './MessageQuickReactions.svelte';
  import { scrollHint } from '#lib/ui/scroll-hint.js';

  let { menu }: { menu: OpenMessageMenu } = $props();

  let open = $derived(menu.id !== null && menu.actions !== null);
  let anchor = $derived.by(() => {
    const { x, y } = menu.point;
    return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) };
  });
</script>

<ContextMenu.Root
  dir={currentDirection()}
  bind:open={
    () => open,
    (next: boolean) => {
      if (!next) menu.close();
    }
  }
>
  {#if open && menu.actions}
    {const actions = $derived(menu.actions())}
    {const rows = $derived(messageMenuRows(actions))}
    <ContextMenu.Portal>
      <ContextMenu.Content
        dir={currentDirection()}
        class="menu-surface message-menu"
        {...overlayLayer()}
        loop
        collisionPadding={collisionPadding(8)}
        customAnchor={anchor}
        preventScroll={false}
      >
        <div class="menu-scroll-content" {@attach scrollHint}>
          <IconContext values={{ 'aria-hidden': 'true' }}>
            {#if actions.onReact}
              {const react = $derived(actions.onReact)}
              <MessageQuickReactions
                count={4}
                onReact={(emoji) => {
                  react(emoji);
                  menu.close();
                }}
                onAdd={
                  actions.onAddReaction
                    ? () => {
                        menu.close();
                        actions.onAddReaction?.();
                      }
                    : undefined
                }
                divider={rows.length > 0}
                roomId={actions.roomId}
              />
            {/if}
            {#each rows as row (row.key)}
              {const RowIcon = $derived(row.icon)}
              {#if row.separated}
                <ContextMenu.Separator class="menu-separator" />
              {/if}
              <ContextMenu.Item
                class={[
                  'menu-item menu-item-trailing-icon',
                  row.destructive && 'menu-item-destructive',
                ]}
                onclick={row.run}
              >
                <RowIcon class={row.mirrored ? 'mirror-rtl' : undefined} />
                <span>{i18n.t(row.label)}</span>
              </ContextMenu.Item>
            {/each}
          </IconContext>
        </div>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  {/if}
</ContextMenu.Root>
