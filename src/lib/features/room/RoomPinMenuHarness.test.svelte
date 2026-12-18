<script lang="ts">
  import type { ComponentProps } from 'svelte';

  import { useCoreClient } from '#lib/core/context.js';
  import { Bookmarks, provideBookmarks } from '#lib/rooms/bookmarks.svelte.js';
  import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

  import { EventItems, provideEventItems } from './messages/event-items.svelte.js';
  import { RoomScopes, provideRoomScopes } from './messages/message-scope.svelte.js';
  import MediaViewer from '#lib/ui/media/MediaViewer.svelte';
  import RoomPinMenu from './RoomPinMenu.svelte';
  import { RoomPins, provideRoomPins } from './room-pins.svelte.js';
  import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.js';

  let { menu, inHeader = false }: { menu: ComponentProps<typeof RoomPinMenu>; inHeader?: boolean } =
    $props();
  let open = $state(false);
  const menuProps = $derived(menu);
  const core = useCoreClient();
  const eventItems = new EventItems(core.rpc.timeline, () => core.session?.account_id ?? null);
  provideEventItems(eventItems);
  const pins = new RoomPins(core, eventItems, () => menuProps.roomId);
  provideRoomPins(pins);
  provideRoomScopes(new RoomScopes(core));
  provideBookmarks(new Bookmarks(core.rpc.account));
</script>

<TooltipProvider>
  {#if inHeader}
    <div class="room-header"><RoomPinMenu {...menuProps} bind:open /></div>
  {:else}
    <RoomPinMenu {...menuProps} bind:open />
  {/if}
  <span data-testid="pins-unread">{pins.unread}</span>
  {#if mediaViewerState.eventId}
    <MediaViewer />
  {/if}
</TooltipProvider>
