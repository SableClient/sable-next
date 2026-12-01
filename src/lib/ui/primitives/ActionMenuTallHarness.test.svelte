<script lang="ts">
  import ActionMenu from './ActionMenu.svelte';
  import ActionMenuItem from './ActionMenuItem.svelte';
</script>

<div style:display="grid" style:height="100%" style:place-items="center">
  <ActionMenu label="Long menu">
    {#snippet trigger({ props })}
      <button {...props} type="button">Long menu</button>
    {/snippet}
    {#each { length: 30 }, index (index)}
      <ActionMenuItem onSelect={() => {}}>Item {index}</ActionMenuItem>
    {/each}
  </ActionMenu>
</div>
