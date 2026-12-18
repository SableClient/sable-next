<script lang="ts">
  import { untrack } from 'svelte';

  import { useCoreClient } from '#lib/core/context.js';
  import { provideRecentReactions, RecentReactions } from '#lib/emoji/recents.svelte.js';
  import { Bookmarks, provideBookmarks } from '#lib/rooms/bookmarks.svelte.js';
  import { PersonaStore, providePersonaStore } from '#lib/personas/personas.svelte.js';
  import { provideRoomList, RoomList } from '#lib/rooms/room-list.svelte.js';
  import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

  import SettingsPanel from './SettingsPanel.svelte';

  interface Props {
    section: string | null;
    shallow?: boolean;
  }

  let { section, shallow = false }: Props = $props();
  const core = useCoreClient();
  provideRoomList(untrack(() => new RoomList(core)));
  provideBookmarks(new Bookmarks(core.rpc.account));
  provideRecentReactions(new RecentReactions(core));
  providePersonaStore(new PersonaStore(core));
</script>

<TooltipProvider>
  <SettingsPanel {section} {shallow} />
</TooltipProvider>
