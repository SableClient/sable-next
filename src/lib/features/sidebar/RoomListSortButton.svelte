<script lang="ts">
  import ArrowsDownUpIcon from 'phosphor-svelte/lib/ArrowsDownUpIcon';

  import { i18n } from '#lib/i18n.js';
  import { ROOM_SORTS, ROOM_SORT_LABELS, SPACE_SORTS } from '#lib/rooms/room-sort.js';
  import { currentSort, type SortKey } from '#lib/rooms/space-sorts.svelte.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';

  import RoomSortItems from './RoomSortItems.svelte';

  interface Props {
    sortKey: SortKey;
    spaceId: string | null;
  }

  let { sortKey, spaceId }: Props = $props();

  let sort = $derived(currentSort(sortKey, spaceId));
  let options = $derived(sortKey === 'spaceSort' ? SPACE_SORTS : ROOM_SORTS);
</script>

<ActionMenu label={i18n.t('nav.sortRooms')}>
  {#snippet trigger({ props })}
    <PanelHeaderButton
      {...props}
      class="room-sort-button selection-open"
      label={`${i18n.t('nav.sortRooms')}: ${i18n.t(ROOM_SORT_LABELS[sort])}`}
      data-active={sort !== options[0]}
    >
      <ArrowsDownUpIcon />
    </PanelHeaderButton>
  {/snippet}
  <RoomSortItems {sortKey} {spaceId} />
</ActionMenu>

<style>
  :global(.room-sort-button[data-active='true']) {
    color: var(--primary-main);
  }
</style>
