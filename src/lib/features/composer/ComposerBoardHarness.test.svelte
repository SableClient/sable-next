<script lang="ts">
  import ComposerBoard from './ComposerBoard.svelte';

  let { top, open = false }: { top: number; open?: boolean } = $props();
</script>

<div style:position="fixed" style:top="{top}px" style:right="16px">
  <ComposerBoard
    roomId="!room:example.test"
    desktop
    {open}
    onPick={() => {}}
    onPickUnicode={() => {}}
  />
</div>
