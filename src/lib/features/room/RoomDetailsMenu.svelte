<script lang="ts">
  import { i18n } from '#lib/i18n.ts';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuAction from '#lib/ui/primitives/ActionMenuAction.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import type { RoomListItemView } from '#src/generated/protocol';
  import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';
  import IconContext from 'phosphor-svelte/lib/IconContext';
  import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
  import type { RoomSession } from './room-session.svelte';
  import ActionMenuSeparator from '#lib/ui/primitives/ActionMenuSeparator.svelte';
  import { roomHasUnread } from '#lib/rooms/unread.js';
  import { useCoreClient } from '#lib/core/context.ts';
  import { roomActions } from './room-actions.js';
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

  let unread = $derived(roomHasUnread(room));
  let actions = $derived(
    roomActions(core, room, {
      unread,
      canInvite: roomSession.permissions?.can_invite ?? false,
      onMarkRead,
      onMarkUnread,
      onInvite,
      onSettings,
      onJumpToTime,
      onReport,
      onLeave,
    })
  );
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
      <ActionMenuAction action={actions.markRead} />
    {:else}
      <ActionMenuAction action={actions.markUnread} />
    {/if}
    <RoomNotificationSubmenu roomId={room.room_id} />

    <ActionMenuSeparator />

    <ActionMenuAction action={actions.invite} />

    <ActionMenuSeparator />

    <ActionMenuAction
      action={{ ...actions.copyExternalLink, label: 'room.menuCopyLink', icon: LinkIcon }}
    />
    <ActionMenuAction action={actions.copyId} />
    <ActionMenuAction action={actions.settings} />
    <ActionMenuAction action={actions.jumpToTime} />

    <ActionMenuSeparator />

    <ActionMenuAction action={actions.report} />
    <ActionMenuAction action={actions.leave} />
  </IconContext>
</ActionMenu>
