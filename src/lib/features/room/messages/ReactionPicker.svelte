<script lang="ts">
  import { currentDirection } from '#lib/language.svelte.js';
  import { Popover } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { ImageUsageView, PackImageView } from '#src/generated/protocol';

  import type { CursorAnchor } from '#lib/ui/cursor-anchor.js';
  import { overlayLayer } from '#lib/ui/overlay-layer.js';
  import { collisionPadding } from '#lib/ui/titlebar-inset.svelte.js';
  import EmoteBoard from '#lib/features/emotes/EmoteBoard.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  interface Props {
    label: string;
    open?: boolean;
    roomId?: string;
    triggerClass?: string;
    tooltip?: boolean;
    anchor?: HTMLElement | CursorAnchor | null;
    onPick: (key: string, sourcePack?: PackImageView['source_pack'], keepOpen?: boolean) => void;
    onOpenChange?: (open: boolean) => void;
    children?: Snippet;
  }

  let {
    label,
    open = $bindable(false),
    roomId = '',
    triggerClass = '',
    tooltip = false,
    anchor = null,
    onPick,
    onOpenChange,
    children,
  }: Props = $props();
  let revision = $state(0);
  let triggerRef = $state<HTMLElement | null>(null);
  let frozen = $state.raw<CursorAnchor | null>(null);

  function handleOpenChange(next: boolean): void {
    open = next;
    if (next) {
      revision += 1;
      const rect = (anchor ?? triggerRef)?.getBoundingClientRect() ?? null;
      frozen = rect ? { getBoundingClientRect: () => rect } : null;
    } else {
      frozen = null;
    }
    onOpenChange?.(next);
  }

  function pick(
    key: string,
    sourcePack: PackImageView['source_pack'] = null,
    keepOpen = false
  ): void {
    if (!keepOpen) {
      open = false;
      onOpenChange?.(false);
    }
    onPick(key, sourcePack, keepOpen);
  }

  function pickImage(image: PackImageView, _usage: ImageUsageView, keepOpen: boolean): void {
    pick(image.url, image.source_pack, keepOpen);
  }

  function pickUnicode(emoji: string, keepOpen: boolean): void {
    pick(emoji, null, keepOpen);
  }
</script>

<Popover.Root bind:open onOpenChange={handleOpenChange}>
  {#if children && tooltip}
    <Tooltip {label}>
      {#snippet trigger({ props })}
        <Popover.Trigger
          {...props}
          bind:ref={triggerRef}
          class={['selection-open', triggerClass]}
          aria-label={label}
        >
          {@render children()}
        </Popover.Trigger>
      {/snippet}
    </Tooltip>
  {:else if children}
    <Popover.Trigger
      bind:ref={triggerRef}
      class={['selection-open', triggerClass]}
      aria-label={label}
    >
      {@render children()}
    </Popover.Trigger>
  {/if}
  <Popover.Portal>
    <Popover.Content
      dir={currentDirection()}
      class="reaction-picker"
      {...overlayLayer()}
      side="top"
      align="end"
      collisionPadding={collisionPadding(12)}
      customAnchor={frozen ?? anchor}
      aria-label={label}
    >
      {#key revision}
        <EmoteBoard
          {roomId}
          unicode
          stickers={false}
          reactions
          onPick={pickImage}
          onPickUnicode={pickUnicode}
        />
      {/key}
    </Popover.Content>
  </Popover.Portal>
</Popover.Root>

<style>
  :global(.reaction-picker) {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    box-shadow: var(--shadow-float);
    color: var(--surface-on-container);
    overflow: hidden;
  }
</style>
