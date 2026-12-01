<script lang="ts">
  import type { MemberView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';

  import RoomNotifications from './RoomNotifications.svelte';
  import RoomSidePanel from './RoomSidePanel.svelte';
  import RoomNotificationsControls from './RoomNotificationsControls.svelte';

  interface Props {
    roomId: string;
    members: readonly MemberView[];
    onJump: (eventId: string) => void;
    modal?: boolean;
    onClose: () => void;
  }

  let { roomId, members, onJump, modal = false, onClose }: Props = $props();

  let filter = $state<'mentions' | 'all'>('all');
  let query = $state('');
</script>

<RoomSidePanel
  title={i18n.t('inbox.notifications')}
  closeLabel={i18n.t('room.notificationsClose')}
  resizeLabel={i18n.t('room.notificationsResize')}
  widthKey="sable-room-notifications-width"
  width={22}
  body="flush"
  {modal}
  {onClose}
>
  {#snippet toolbar()}
    <RoomNotificationsControls bind:filter bind:query />
  {/snippet}
  <RoomNotifications {roomId} {members} {filter} {query} {onJump} />
</RoomSidePanel>
