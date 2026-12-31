<script lang="ts" module>
  export type RoomDialog = 'topic' | 'invite' | 'jump' | 'report' | 'leave' | 'settings';
</script>

<script lang="ts">
  import type { RoomListItemView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';
  import JumpToTimeDialog from './timeline/JumpToTimeDialog.svelte';
  import LeaveRoomDialog from './LeaveRoomDialog.svelte';
  import MessageReportDialog from './messages/MessageReportDialog.svelte';
  import { sendReport } from './messages/report';
  import RoomInviteDialog from './RoomInviteDialog.svelte';
  import RoomSettingsDialog from './settings/RoomSettingsDialog.svelte';
  import RoomTopicViewer from './RoomTopicViewer.svelte';
  import { leaveRoomView } from './room-navigation.js';

  interface Props {
    room: RoomListItemView | undefined;
    roomId: string;
    roomName: string;
    topic: string | null;
    dialog: RoomDialog | null;
    onJump: (eventId: string) => void;
    onMatrixLink: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
  }

  let {
    room,
    roomId,
    roomName,
    topic,
    dialog = $bindable(),
    onJump,
    onMatrixLink,
  }: Props = $props();
  const core = useCoreClient();

  function show(name: RoomDialog, open: boolean): void {
    if (open) dialog = name;
    else if (dialog === name) dialog = null;
  }
</script>

<RoomTopicViewer
  open={dialog === 'topic'}
  {roomName}
  topic={topic ?? ''}
  topicHtml={room?.topic_html ?? null}
  onOpenChange={(open: boolean) => show('topic', open)}
  onMatrixLink={(link, anchor) => {
    show('topic', false);
    onMatrixLink(link, anchor);
  }}
/>

<RoomInviteDialog
  open={dialog === 'invite'}
  room={room ?? null}
  onOpenChange={(open: boolean) => show('invite', open)}
/>

<JumpToTimeDialog
  open={dialog === 'jump'}
  {roomId}
  onOpenChange={(open: boolean) => show('jump', open)}
  {onJump}
/>

<MessageReportDialog
  bind:open={() => dialog === 'report', (open) => show('report', open)}
  title={i18n.t(room?.room_kind === 'space' ? 'room.menuReportSpace' : 'room.menuReport')}
  hint={i18n.t('room.reportHint')}
  onReport={(reason) => {
    const target = roomId;
    void sendReport(() => core.rpc.rooms.report({ room_id: target, reason: reason ?? '' }));
  }}
/>

<LeaveRoomDialog
  open={dialog === 'leave'}
  room={room ?? null}
  onOpenChange={(open: boolean) => show('leave', open)}
  onLeft={leaveRoomView}
/>

<RoomSettingsDialog
  open={dialog === 'settings'}
  room={room ?? null}
  onOpenChange={(open: boolean) => show('settings', open)}
/>
