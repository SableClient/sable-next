<script lang="ts">
  let { emoji }: { emoji?: string | null } = $props();
</script>

{#if emoji}
  <span>{emoji}</span>
{/if}

<style>
  span {
    margin-inline-end: var(--space-150);
  }
</style>
