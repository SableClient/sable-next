<script lang="ts">
  import type { MemberView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import RoomPinList from './RoomPinList.svelte';
  import RoomSidePanel from './RoomSidePanel.svelte';

  interface Props {
    roomId: string;
    members: readonly MemberView[];
    canPin: boolean;
    onJump: (eventId: string) => void;
    modal?: boolean;
    onClose: () => void;
  }

  let { roomId, members, canPin, onJump, modal, onClose }: Props = $props();
</script>

<RoomSidePanel
  title={i18n.t('room.pinsTitle')}
  closeLabel={i18n.t('room.pinsClose')}
  resizeLabel={i18n.t('room.pinsResize')}
  widthKey="sable-pinned-list-width"
  width={22}
  body="flush"
  {modal}
  {onClose}
>
  <RoomPinList {roomId} {members} {canPin} {onJump} {onClose} />
</RoomSidePanel>

<style>
  :global(.menu-surface.pin-menu) {
    --menu-max-height: min(28rem, 70dvh, var(--bits-floating-available-height, 100dvh));

    gap: var(--space-200);
    width: min(28rem, calc(100vw - var(--space-500)));
  }

  :global(.pin-menu > .menu-scroll-content) {
    grid-template-rows: auto minmax(0, 1fr);
    overflow: hidden;
  }

  :global(.pin-button) {
    position: relative;
  }

  :global(.pin-menu .pin-list) {
    height: min(24rem, 60dvh);
  }
</style>
