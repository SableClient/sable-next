<script lang="ts">
  import type { ComponentProps } from 'svelte';

  import { useCoreClient } from '#lib/core/context.js';
  import { Bookmarks, provideBookmarks } from '#lib/rooms/bookmarks.svelte.js';

  import { EventItems, provideEventItems } from './messages/event-items.svelte.js';
  import { RoomScopes, provideRoomScopes } from './messages/message-scope.svelte.js';
  import MediaViewer from '#lib/ui/media/MediaViewer.svelte';
  import { RoomPins, provideRoomPins } from './room-pins.svelte.js';
  import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.js';
  import RoomPinList from './RoomPinList.svelte';
  import { i18n } from '#lib/i18n.js';
  import RoomSidePanel from './RoomSidePanel.svelte';
  import RoomPinPanel from './RoomPinPanel.svelte';

  let { menu }: { menu: ComponentProps<typeof RoomPinPanel> } = $props();
  let open = $state(false);
  const menuProps = $derived(menu);
  const core = useCoreClient();
  const eventItems = new EventItems(core.rpc.timeline, () => core.session?.account_id ?? null);
  provideEventItems(eventItems);
  const pins = new RoomPins(core, eventItems, () => menuProps.roomId);
  provideRoomPins(pins);
  provideRoomScopes(new RoomScopes(core));
  provideBookmarks(new Bookmarks(core));
</script>

<button type="button" aria-label={i18n.t('room.pinsTitle')} onclick={() => (open = true)}>
  {i18n.t('room.pinsTitle')}
</button>
{#if open}
  <RoomSidePanel
    title={i18n.t('room.pinsTitle')}
    closeLabel={i18n.t('room.pinsClose')}
    resizeLabel={i18n.t('room.pinsResize')}
    widthKey="sable-pinned-list-width"
    width={22}
    body="flush"
    modal
    onClose={() => {
      open = false;
      menuProps.onClose?.();
    }}
  >
    <RoomPinList
      {...menuProps}
      onClose={() => {
        open = false;
        menuProps.onClose?.();
      }}
    />
  </RoomSidePanel>
{/if}

<span data-testid="pins-unread">{pins.unread}</span>

{#if mediaViewerState.eventId}
  <MediaViewer />
{/if}
