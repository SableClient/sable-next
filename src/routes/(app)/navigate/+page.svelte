<script lang="ts">
  import { afterNavigate, goto } from '$app/navigation';
  import { resolve } from '$app/paths';

  import type { RoomListItemView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import { jumpRoomPath } from '#lib/rooms/permalink.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import AppPageShell from '#lib/ui/primitives/AppPageShell.svelte';
  import RoomJumpList from '#lib/ui/shortcuts/RoomJumpList.svelte';

  const roomList = useRoomList();
  let fromHome = false;

  afterNavigate(({ from }) => {
    if (from) fromHome = from.route.id?.startsWith('/(app)/home') ?? false;
  });

  function select(room: RoomListItemView): void {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- jumpRoomPath() resolves the route itself
    void goto(jumpRoomPath(roomList.rooms, room.room_id, preferences.showHome && fromHome));
  }

  function back(): void {
    void goto(resolve('/(app)/rooms'));
  }
</script>

<AppPageShell class="navigate-page" title={i18n.t('nav.navigate')} density="compact">
  <RoomJumpList onSelect={select} onClose={back} />
</AppPageShell>

<style>
  :global(.app-page-shell.navigate-page) {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  :global(.navigate-page .jump-list) {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  :global(.navigate-page .jump-list ul) {
    align-content: start;
    flex: 1;
    max-height: none;
    min-height: 0;
  }
</style>
