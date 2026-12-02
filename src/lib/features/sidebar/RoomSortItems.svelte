<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { ROOM_SORTS, ROOM_SORT_LABELS, SPACE_SORTS } from '#lib/rooms/room-sort.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import ActionMenuCheckItem from '#lib/ui/primitives/ActionMenuCheckItem.svelte';

  interface Props {
    sortKey: 'directSort' | 'roomSort' | 'spaceSort';
  }

  let { sortKey }: Props = $props();

  let sort = $derived(preferences[sortKey]);
  let options = $derived(sortKey === 'spaceSort' ? SPACE_SORTS : ROOM_SORTS);
</script>

{#each options as option (option)}
  <ActionMenuCheckItem
    checked={sort === option}
    label={i18n.t(ROOM_SORT_LABELS[option])}
    onSelect={() => {
      setPreference(sortKey, option);
    }}
  />
{/each}
