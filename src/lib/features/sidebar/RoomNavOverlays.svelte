<script lang="ts">
  import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
  import IconContext from 'phosphor-svelte/lib/IconContext';
  import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
  import PushPinSlashIcon from 'phosphor-svelte/lib/PushPinSlashIcon';

  import type { RoomListItemView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import CallVolumePopover from '#lib/features/call/CallVolumePopover.svelte';
  import LeaveRoomDialog from '#lib/features/room/LeaveRoomDialog.svelte';
  import MentionProfile from '#lib/features/room/members/MentionProfile.svelte';
  import RoomInviteDialog from '#lib/features/room/RoomInviteDialog.svelte';
  import RoomSettingsDialog from '#lib/features/room/settings/RoomSettingsDialog.svelte';
  import { i18n } from '#lib/i18n.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';

  import type { NavOverlays } from './nav-overlays.svelte.js';
  import RoomOptionsMenu from '#lib/features/room/RoomOptionsMenu.svelte';
  import { saveThreadSidebarAction, useThreadSidebar } from '#lib/rooms/thread-sidebar.svelte.js';

  interface Props {
    overlays: NavOverlays;
    pinnedSpaceIds: ReadonlySet<string>;
    onTogglePin?: (roomId: string) => void;
    onCallVolume?: (userId: string, volume: number) => void;
    onLobby: (room: RoomListItemView) => void;
  }

  let { overlays, pinnedSpaceIds, onTogglePin, onCallVolume, onLobby }: Props = $props();

  const core = useCoreClient();
  const roomList = useRoomList();
  const threadSidebar = useThreadSidebar();

  let menu = $derived(overlays.menu);
  let settingsRoom = $derived(roomList.byId(overlays.settingsRoomId) ?? null);
  let leaveRoom = $derived(roomList.byId(overlays.leaveRoomId) ?? null);
  let inviteRoom = $derived(roomList.byId(overlays.inviteRoomId) ?? null);
</script>

{#if menu?.kind === 'volume'}
  <CallVolumePopover
    bind:open={overlays.menuOpen}
    anchor={menu.anchor}
    userId={menu.userId}
    name={menu.name}
    onVolumeChange={onCallVolume}
  />
{/if}

{#if menu?.kind === 'participant'}
  <MentionProfile
    bind:open={overlays.menuOpen}
    userId={menu.userId}
    member={null}
    roomId={menu.roomId}
    profile={core.profile(menu.userId)}
    anchor={menu.anchor}
  />
{/if}

<RoomSettingsDialog
  open={settingsRoom !== null}
  room={settingsRoom}
  onOpenChange={(open) => {
    if (!open) overlays.settingsRoomId = null;
  }}
/>

<RoomInviteDialog
  open={inviteRoom !== null}
  room={inviteRoom}
  onOpenChange={(open) => {
    if (!open) overlays.inviteRoomId = null;
  }}
/>

<LeaveRoomDialog
  open={leaveRoom !== null}
  room={leaveRoom}
  onOpenChange={(open) => {
    if (!open) overlays.leaveRoomId = null;
  }}
/>

{#if menu?.kind === 'room'}
  {const fromTrigger = $derived('focus' in menu.anchor)}
  {const pinRoomId = $derived(menu.room.room_id)}
  {const pinnable = $derived(
    onTogglePin !== undefined && menu.room.room_kind === 'space' && menu.room.state === 'joined'
  )}
  {const pinned = $derived(pinnedSpaceIds.has(pinRoomId))}
  {#key menu.room.room_id}
    <RoomOptionsMenu
      room={menu.room}
      parentSpaceId={menu.parentSpaceId}
      anchor={menu.anchor}
      align={fromTrigger ? 'end' : 'start'}
      side={fromTrigger ? 'bottom' : 'right'}
      bind:open={overlays.menuOpen}
      onSettings={(room) => {
        overlays.settingsRoomId = room.room_id;
      }}
      onLeave={(room) => {
        overlays.leaveRoomId = room.room_id;
      }}
      {onLobby}
      onPin={pinnable && !pinned ? () => onTogglePin?.(pinRoomId) : undefined}
      onUnpin={pinnable && pinned ? () => onTogglePin?.(pinRoomId) : undefined}
    />
  {/key}
{/if}

{#if menu?.kind === 'thread' && threadSidebar}
  {const fromTrigger = $derived('focus' in menu.anchor)}
  {const target = $derived(menu)}
  {#key `${target.roomId}:${target.thread.id}`}
    <ActionMenu
      bind:open={overlays.menuOpen}
      label={i18n.t('timeline.threadMenu')}
      class="room-options-menu"
      anchor={menu.anchor}
      align={fromTrigger ? 'end' : 'start'}
      side={fromTrigger ? 'bottom' : 'right'}
    >
      <IconContext values={{ 'aria-hidden': 'true' }}>
        <ActionMenuItem
          disabled={!threadSidebar.ready}
          onSelect={() => {
            saveThreadSidebarAction(
              threadSidebar.togglePin(target.roomId, target.thread.id),
              'timeline.threadPinFailed',
              'personal pin'
            );
          }}
        >
          {#if threadSidebar.hasPin(target.roomId, target.thread.id)}
            <PushPinSlashIcon />
            {i18n.t('timeline.threadUnpin')}
          {:else}
            <PushPinIcon />
            {i18n.t('timeline.threadPin')}
          {/if}
        </ActionMenuItem>
        <ActionMenuItem
          disabled={!threadSidebar.ready}
          onSelect={() => {
            saveThreadSidebarAction(
              threadSidebar.setDismissed(target.roomId, target.thread.id, true),
              'timeline.threadDismissFailed',
              'sidebar dismissal'
            );
          }}
        >
          <EyeSlashIcon />
          {i18n.t('timeline.threadDismissSidebar')}
        </ActionMenuItem>
      </IconContext>
    </ActionMenu>
  {/key}
{/if}
