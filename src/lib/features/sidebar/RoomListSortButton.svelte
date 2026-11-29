<script lang="ts">
  import ArrowsDownUpIcon from 'phosphor-svelte/lib/ArrowsDownUpIcon';

  import { i18n } from '#lib/i18n.js';
  import { ROOM_SORTS, ROOM_SORT_LABELS } from '#lib/rooms/room-sort.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuCheckItem from '#lib/ui/primitives/ActionMenuCheckItem.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';

  interface Props {
    sortKey: 'directSort' | 'roomSort';
  }

  let { sortKey }: Props = $props();

  let sort = $derived(preferences[sortKey]);
</script>

<ActionMenu label={i18n.t('nav.sortRooms')}>
  {#snippet trigger({ props })}
    <PanelHeaderButton
      {...props}
      class="room-sort-button selection-open"
      label={`${i18n.t('nav.sortRooms')}: ${i18n.t(ROOM_SORT_LABELS[sort])}`}
      data-active={sort !== 'recent'}
    >
      <ArrowsDownUpIcon />
    </PanelHeaderButton>
  {/snippet}
  {#each ROOM_SORTS as option (option)}
    <ActionMenuCheckItem
      checked={sort === option}
      label={i18n.t(ROOM_SORT_LABELS[option])}
      onSelect={() => {
        setPreference(sortKey, option);
      }}
    />
  {/each}
</ActionMenu>

<style>
  :global(.room-sort-button[data-active='true']) {
    color: var(--primary-main);
  }
</style>
