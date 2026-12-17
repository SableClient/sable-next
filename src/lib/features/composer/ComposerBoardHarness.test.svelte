<script lang="ts">
  import ComposerBoard from './ComposerBoard.svelte';

  let {
    top,
    open = false,
    desktop = true,
    onPickUnicode = () => {},
  }: {
    top: number;
    open?: boolean;
    desktop?: boolean;
    onPickUnicode?: (emoji: string) => void;
  } = $props();
</script>

<div style:position="fixed" style:top="{top}px" style:right="16px">
  <ComposerBoard roomId="!room:example.test" {desktop} {open} onPick={() => {}} {onPickUnicode} />
</div>
