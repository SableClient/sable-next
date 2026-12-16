<script lang="ts">
  import type { Snippet } from 'svelte';

  import { AppLayout } from '#lib/ui/app-layout.svelte.js';

  import BottomSheet from './BottomSheet.svelte';
  import DialogFrame from './DialogFrame.svelte';

  interface Props {
    open?: boolean;
    label: string;
    closeLabel: string;
    expandable?: boolean;
    onOpenAutoFocus?: (event: Event) => void;
    children: Snippet<[boolean]>;
  }

  let {
    open = $bindable(false),
    label,
    closeLabel,
    expandable,
    onOpenAutoFocus,
    children,
  }: Props = $props();

  const appLayout = new AppLayout();
  let desktop = $derived(appLayout.current);
</script>

{#if desktop}
  <DialogFrame bind:open variant="verification" {label} {onOpenAutoFocus}>
    {@render children(true)}
  </DialogFrame>
{:else}
  <BottomSheet bind:open {label} {closeLabel} {expandable} {onOpenAutoFocus}>
    {@render children(false)}
  </BottomSheet>
{/if}
