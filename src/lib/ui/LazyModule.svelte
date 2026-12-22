<script lang="ts" generics="Module">
  import { onMount, type Snippet } from 'svelte';

  interface Props {
    load: () => Promise<Module>;
    children: Snippet<[Module]>;
  }

  let { load, children }: Props = $props();
  let loaded = $state.raw<Module>();

  onMount(() => {
    void load().then((module) => {
      loaded = module;
    });
  });
</script>

{#if loaded}
  {@render children(loaded)}
{/if}
