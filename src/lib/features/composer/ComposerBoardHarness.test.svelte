<script lang="ts">
  import ComposerBoard from './ComposerBoard.svelte';

  let { top }: { top: number } = $props();
</script>

<div style:position="fixed" style:top="{top}px" style:right="16px">
  <ComposerBoard roomId="!room:example.test" desktop onPick={() => {}} onPickUnicode={() => {}} />
</div>
