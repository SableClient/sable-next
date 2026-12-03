<script lang="ts">
  import { i18n } from '#lib/i18n.ts';
  import Button from '#lib/ui/primitives/Button.svelte';
  import SearchField from '#lib/ui/primitives/SearchField.svelte';

  interface Props {
    filter: 'all' | 'mentions';
    query: string;
  }

  let { filter = $bindable(), query = $bindable() }: Props = $props();

  const filters = [
    { value: 'all', label: 'inbox.filterAll' },
    { value: 'mentions', label: 'inbox.filterMentions' },
  ] as const;
</script>

<div class="filters" role="group" aria-label={i18n.t('inbox.filterLabel')}>
  {#each filters as option (option.value)}
    <Button
      variant="ghost"
      size="small"
      class="choice"
      aria-pressed={option.value === filter}
      onclick={() => (filter = option.value)}
    >
      {i18n.t(option.label)}
    </Button>
  {/each}
</div>
<SearchField bind:value={query} label={i18n.t('room.notificationsSearch')} />

<style>
  .filters {
    display: flex;
    gap: var(--space-200);
  }
</style>
