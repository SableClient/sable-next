<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes } from 'svelte/elements';

  import { i18n } from '#lib/i18n.js';
  import { longPress, mouseContextMenu } from '#lib/ui/long-press.svelte.js';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import type { NavMenuTarget, NavOverlays } from './nav-overlays.svelte.js';
  import RoomOptionsButton from './RoomOptionsButton.svelte';
  import RoomThreadLines from './RoomThreadLines.svelte';
  import type { Thread } from './space-tree.js';

  interface Props extends Omit<HTMLAnchorAttributes, 'children' | 'class' | 'role' | 'type'> {
    rowKey?: string;
    threads: readonly Thread[] | undefined;
    depth: number;
    collapsed: boolean;
    closed?: boolean;
    small?: boolean;
    unread?: boolean;
    tooltip?: string;
    overlays: NavOverlays;
    menu: NavMenuTarget | null;
    actions?: Snippet;
    children: Snippet;
  }

  let {
    rowKey,
    href,
    threads,
    depth,
    collapsed,
    closed = false,
    small = false,
    unread = false,
    tooltip,
    overlays,
    menu,
    actions,
    children,
    ...rest
  }: Props = $props();

  function openMenu(event: MouseEvent): void {
    if (menu) overlays.showAtCursor(event, menu);
  }
</script>

{#snippet row({ props }: { props: Record<string, unknown> })}
  <svelte:element
    this={href ? 'a' : 'button'}
    {...props}
    {...rest}
    {href}
    type={href ? undefined : 'button'}
    role="treeitem"
    class={
      href
        ? ['room-row selection-current selection-layer', { unread }]
        : 'room-category selection-layer'
    }
    style:--room-depth={collapsed ? 0 : depth}
    oncontextmenu={mouseContextMenu(openMenu)}
    {@attach longPress({ enabled: () => menu !== null, onPress: openMenu })}
  >
    {@render children()}
  </svelte:element>
{/snippet}

<div class={['room-row-wrap', { 'closed-row': closed, collapsed, small }]} data-row-key={rowKey}>
  <RoomThreadLines {threads} {collapsed} />
  {#if tooltip}
    <Tooltip label={tooltip} side="right" trigger={row} />
  {:else}
    {@render row({ props: {} })}
  {/if}
  {#if menu && !collapsed}
    <span class="room-options-slot">
      {@render actions?.()}
      <RoomOptionsButton
        label={menu.kind === 'thread' ? i18n.t('timeline.threadMenu') : undefined}
        open={overlays.openedByButton(menu)}
        onToggle={(trigger) => {
          overlays.toggle(trigger, menu);
        }}
      />
    </span>
  {/if}
</div>

<style>
  @media (prefers-reduced-motion: no-preference) {
    .room-row-wrap {
      transition: background-color var(--motion-fast) var(--motion-easing-standard);
    }
  }

  .room-row-wrap {
    align-items: center;
    border-radius: var(--radius);
    display: flex;
    min-width: 0;
    position: relative;
  }

  .room-options-slot {
    align-items: center;
    display: flex;
    flex: none;
    margin-inline-end: var(--space-100);
  }

  @media (any-hover: hover) and (any-pointer: fine) and (not (any-pointer: coarse)) {
    .room-row-wrap:not(
        .collapsed,
        :has(:global(.room-status > *), :global(.voice-live), :global(.thread-row-status))
      ):is(:hover, :focus-within)
      .room-row,
    .room-row-wrap:not(
        .collapsed,
        :has(:global(.room-status > *), :global(.voice-live), :global(.thread-row-status))
      ):has(:global(.room-options-trigger[data-state='open']))
      .room-row {
      padding-inline-end: calc(var(--space-100) + var(--space-600));
    }

    .room-row-wrap:not(.collapsed):has(.room-options-slot > :global(:nth-child(2))):is(
        :hover,
        :focus-within,
        :has(:global(.room-options-trigger[data-state='open']))
      )
      .room-row {
      padding-inline-end: calc(var(--space-100) + 2 * var(--space-600));
    }

    .room-row-wrap:not(.collapsed):has(.room-options-slot > :global(:nth-child(2))):is(
        :hover,
        :focus-within,
        :has(:global(.room-options-trigger[data-state='open']))
      )
      :is(:global(.room-status), :global(.voice-live)) {
      display: none;
    }

    .room-options-slot {
      inset-inline-end: 0;
      margin-inline-end: var(--space-100);
      pointer-events: none;
      position: absolute;
      top: 50%;
      translate: 0 -50%;
      z-index: 1;
    }

    .room-options-slot :global(.room-options-trigger) {
      opacity: 0;
      pointer-events: none;
    }

    .room-row-wrap:hover .room-options-slot :global(.room-options-trigger),
    .room-row-wrap:focus-within .room-options-slot :global(.room-options-trigger),
    .room-options-slot :global(.room-options-trigger[data-state='open']) {
      opacity: 1;
      pointer-events: auto;
    }

    .room-row-wrap:is(:hover, :focus-within)
      :is(:global(.room-status), :global(.voice-live), :global(.thread-row-status)),
    .room-row-wrap:has(:global(.room-options-trigger[data-state='open']))
      :is(:global(.room-status), :global(.voice-live), :global(.thread-row-status)) {
      opacity: 0;
      pointer-events: none;
    }
  }

  @media (hover: none) and (pointer: coarse) {
    .room-options-slot :global(.room-menu-trigger) {
      display: none;
    }
  }

  .room-row-wrap:focus-within {
    --room-icon-plate: var(--bg-container-hover);

    background: var(--bg-container-hover);
  }

  .room-row-wrap.closed-row {
    display: none;
  }

  @media (any-hover: hover) and (any-pointer: fine) {
    .room-row-wrap:hover {
      --room-icon-plate: var(--bg-container-hover);

      background: var(--bg-container-hover);
    }
  }

  .room-row {
    align-items: center;
    background: transparent;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    flex: 1;
    font: inherit;
    font-weight: var(--font-weight-normal);
    gap: var(--space-200);
    min-height: 2.25rem;
    min-width: 0;
    padding: 0 var(--space-100) 0 calc(var(--space-200) + var(--room-depth, 0) * var(--space-400));
    text-decoration: none;
  }

  .room-row[aria-current='page'] {
    --room-icon-plate: var(--bg-container-active);

    background: var(--bg-container-active);
    color: var(--bg-on-container);
  }

  .room-row[aria-current='page']:hover {
    --room-icon-plate: var(--bg-container-active);

    background: var(--bg-container-active);
    color: var(--bg-on-container);
  }

  .room-row.unread {
    font-weight: var(--font-weight-bold);
  }

  .room-row-wrap.small .room-row {
    font-size: var(--font-size-small);
    min-height: 1.875rem;
  }

  .room-row-wrap.small :global(svg) {
    flex: none;
  }

  .room-row :global(.room-avatar) {
    display: inline-flex;
    flex: none;
    position: relative;
  }

  .room-row :global(.room-icon) {
    align-items: center;
    border-radius: var(--radius);
    display: flex;
    flex: 0 0 1.5rem;
    height: 1.5rem;
    justify-content: center;
    overflow: hidden;
    width: 1.5rem;
  }

  :global(.room-avatar-icon) {
    --avatar-size: 1.5rem;
  }

  :global(.room-avatar .room-presence) {
    inset-inline-end: -0.125rem;
    bottom: -0.125rem;
    position: absolute;
  }

  :global(.room-avatar-icon.glyph) {
    opacity: var(--opacity-p300);
  }

  :global(.room-avatar-icon) :global(.media-image-tint) {
    color: var(--bg-on-container);
    inset: calc((var(--avatar-size) - var(--icon-size-small)) / 2);
    opacity: 1;
  }

  :global(.room-avatar-icon.glyph .avatar-fallback) {
    background: none;
  }

  .room-row.unread :global(.room-avatar-icon.glyph),
  .room-row[aria-current='page'] :global(.room-avatar-icon.glyph) {
    opacity: var(--opacity-p500);
  }

  .room-row[aria-current='page'] :global(.room-avatar-icon)::after {
    border-radius: inherit;
    box-shadow: inset 0 0 0 var(--border-width) var(--primary-main);
    content: '';
    inset: 0;
    position: absolute;
  }

  .room-row :global(.room-icon svg),
  :global(.room-avatar-icon svg) {
    height: var(--icon-size-small);
    width: var(--icon-size-small);
  }

  .room-category {
    align-items: center;
    background: transparent;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    flex: 1;
    font: inherit;
    font-size: var(--font-size-label);
    font-weight: var(--font-weight-500);
    gap: var(--space-100);
    min-height: var(--control-height-medium);
    min-width: 0;
    opacity: var(--opacity-p300);
    padding: 0 var(--space-100) 0 calc(var(--space-200) + var(--room-depth, 0) * var(--space-400));
    text-align: start;
  }

  .room-category:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: 2px;
  }

  :global(.room-avatar-icon.voice) {
    font-size: var(--font-size-body);
  }

  .room-row-wrap.collapsed {
    justify-content: center;
    padding-inline-end: 0;
  }

  .room-row-wrap.collapsed .room-row {
    flex: none;
    justify-content: center;
    padding: 0;
    position: relative;
    width: var(--avatar-size-small);
  }

  .room-row-wrap.collapsed .room-row:has(:global(.voice-live)) {
    flex-direction: column;
    gap: var(--space-050);
    padding-block: var(--space-100);
  }

  .room-row-wrap.collapsed :global(.voice-live) {
    opacity: 1;
  }

  .room-row-wrap.collapsed :global(.voice-faces .avatar-root.voice-face) {
    --avatar-size: 1rem;
  }

  .room-row-wrap.collapsed .room-row :global(.room-collapsed-badge) {
    inset-inline-end: 0.125rem;
    position: absolute;
    top: 0.125rem;
  }

  .room-row-wrap.collapsed .room-category {
    flex: none;
    justify-content: center;
    margin: 0 auto;
    padding: 0;
    width: var(--avatar-size-small);
  }

  @media (--app-layout) {
    .room-category {
      min-height: 2rem;
    }
  }
</style>
