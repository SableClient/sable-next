<script lang="ts">
  import { i18n } from '#lib/i18n.ts';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import type { RoomListItemView } from '#src/generated/protocol';
  import ChecksIcon from 'phosphor-svelte/lib/ChecksIcon';
  import CircleDashedIcon from 'phosphor-svelte/lib/CircleDashedIcon';
  import ClockCounterClockwiseIcon from 'phosphor-svelte/lib/ClockCounterClockwiseIcon';
  import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';
  import FingerprintIcon from 'phosphor-svelte/lib/FingerprintIcon';
  import FlagIcon from 'phosphor-svelte/lib/FlagIcon';
  import GearIcon from 'phosphor-svelte/lib/GearIcon';
  import IconContext from 'phosphor-svelte/lib/IconContext';
  import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
  import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
  import UserPlusIcon from 'phosphor-svelte/lib/UserPlusIcon';
  import type { RoomSession } from './room-session.svelte';
  import ActionMenuSeparator from '#lib/ui/primitives/ActionMenuSeparator.svelte';
  import { copyRoomLink } from '#lib/rooms/permalink.ts';
  import { useCoreClient } from '#lib/core/context.ts';
  import { preferences } from '#lib/settings/preferences.svelte.ts';
  import { copyText } from '#lib/platform/clipboard.ts';
  import RoomNotificationSubmenu from './RoomNotificationSubmenu.svelte';

  interface Props {
    open: boolean;
    room: RoomListItemView;
    roomSession: RoomSession;
    onMarkRead: () => void;
    onMarkUnread: () => void;
    onInvite: () => void;
    onSettings: () => void;
    onReport: () => void;
    onLeave: () => void;
    onJumpToTime?: () => void;
  }

  let {
    open = $bindable(),
    room,
    roomSession,
    onMarkRead,
    onMarkUnread,
    onInvite,
    onSettings,
    onJumpToTime,
    onReport,
    onLeave,
  }: Props = $props();

  const core = useCoreClient();

  let unread = $derived(
    (room?.unread ?? 0) > 0 || (room?.highlight ?? 0) > 0 || (room?.marked_unread ?? false)
  );

  async function copyLink(): Promise<void> {
    await copyRoomLink(core, room);
  }

  async function copyId(): Promise<void> {
    try {
      await copyText(room.room_id);
    } catch (error) {
      console.debug('[sable room] copy id failed', error);
    }
  }
</script>

<ActionMenu bind:open label={i18n.t('common.moreOptions')} class="room-options-menu">
  {#snippet trigger({ props })}
    <PanelHeaderButton
      {...props}
      class="room-menu-button selection-open"
      label={i18n.t('common.moreOptions')}
    >
      <DotsThreeVerticalIcon />
    </PanelHeaderButton>
  {/snippet}

  <IconContext values={{ 'aria-hidden': 'true' }}>
    {#if unread}
      <ActionMenuItem onSelect={onMarkRead}>
        <ChecksIcon />
        {i18n.t('common.markAsRead')}
      </ActionMenuItem>
    {:else}
      <ActionMenuItem disabled={!room} onSelect={onMarkUnread}>
        <CircleDashedIcon />
        {i18n.t('room.menuMarkUnread')}
      </ActionMenuItem>
    {/if}
    <RoomNotificationSubmenu roomId={room.room_id} />

    <ActionMenuSeparator />

    <ActionMenuItem disabled={!roomSession.permissions?.can_invite} onSelect={onInvite}>
      <UserPlusIcon />
      {i18n.t('room.menuInvite')}
    </ActionMenuItem>

    <ActionMenuSeparator />

    <ActionMenuItem onSelect={copyLink}>
      <LinkIcon />
      {i18n.t('room.menuCopyLink')}
    </ActionMenuItem>
    {#if preferences.developerTools}
      <ActionMenuItem onSelect={copyId}>
        <FingerprintIcon />
        {i18n.t('room.menuCopyId')}
      </ActionMenuItem>
    {/if}
    <ActionMenuItem onSelect={onSettings}>
      <GearIcon />
      {i18n.t('room.menuSettings')}
    </ActionMenuItem>
    {#if onJumpToTime}
      <ActionMenuItem onSelect={onJumpToTime}>
        <ClockCounterClockwiseIcon />
        {i18n.t('room.menuJumpToTime')}
      </ActionMenuItem>
    {/if}

    <ActionMenuSeparator />

    <ActionMenuItem destructive disabled={!room} onSelect={onReport}>
      <FlagIcon />
      {room?.room_kind === 'space' ? i18n.t('room.menuReportSpace') : i18n.t('room.menuReport')}
    </ActionMenuItem>
    <ActionMenuItem destructive onSelect={onLeave}>
      <SignOutIcon />
      {room?.room_kind === 'space' ? i18n.t('room.menuLeaveSpace') : i18n.t('room.menuLeave')}
    </ActionMenuItem>
  </IconContext>
</ActionMenu>
