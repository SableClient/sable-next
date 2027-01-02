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
