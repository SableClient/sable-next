<script lang="ts">
  import type { RoomListItemView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import LazyModule from '#lib/ui/LazyModule.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';

  import type { RoomSettingsSectionId } from './room-settings-sections';

  interface Props {
    open: boolean;
    room: RoomListItemView | null;
    initialSection?: RoomSettingsSectionId | null;
    onOpenChange: (open: boolean) => void;
  }

  let { open, room, initialSection = null, onOpenChange }: Props = $props();
</script>

<DialogFrame {open} {onOpenChange} variant="settings" label={i18n.t('room.settingsTitle')}>
  <LazyModule load={() => import('./RoomSettings.svelte')}>
    {#snippet children({ default: RoomSettings })}
      <RoomSettings
        {open}
        {room}
        {initialSection}
        onClose={() => {
          onOpenChange(false);
        }}
      />
    {/snippet}
  </LazyModule>
</DialogFrame>
