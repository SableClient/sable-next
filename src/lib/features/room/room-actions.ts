import type { RoomListItemView } from '#src/generated/protocol';
import ChecksIcon from 'phosphor-svelte/lib/ChecksIcon';
import CircleDashedIcon from 'phosphor-svelte/lib/CircleDashedIcon';
import ClockCounterClockwiseIcon from 'phosphor-svelte/lib/ClockCounterClockwiseIcon';
import FingerprintIcon from 'phosphor-svelte/lib/FingerprintIcon';
import FlagIcon from 'phosphor-svelte/lib/FlagIcon';
import GearIcon from 'phosphor-svelte/lib/GearIcon';
import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
import UserPlusIcon from 'phosphor-svelte/lib/UserPlusIcon';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { t } from '#lib/i18n.js';
import { copyText } from '#lib/platform/clipboard.js';
import { copyRoomLink, type PermalinkFormat } from '#lib/rooms/permalink.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import type { ActionItem } from '#lib/ui/primitives/action-menu.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

interface RoomActionOptions {
  unread: boolean;
  canInvite: boolean;
  onMarkRead: () => void;
  onMarkUnread?: () => void;
  onInvite: () => void;
  onSettings: () => void;
  onJumpToTime?: () => void;
  onReport?: () => void;
  onLeave: () => void;
}

async function copyRoomId(roomId: string): Promise<void> {
  try {
    await copyText(roomId);
    toasts.info(t('common.copied'));
  } catch (error) {
    console.debug('[sable room] copy id failed', error);
    toasts.error(t('errors.copyFailed'));
  }
}

export function roomActions(
  core: Pick<CoreClient, 'rpc' | 'session'>,
  room: RoomListItemView | null,
  options: RoomActionOptions
) {
  const isSpace = room?.room_kind === 'space';
  const copyLink = (format: PermalinkFormat) => () => {
    if (room) void copyRoomLink(core, room, null, format);
  };

  return {
    markRead: {
      label: 'common.markAsRead',
      icon: ChecksIcon,
      disabled: !options.unread,
      run: options.onMarkRead,
    },
    markUnread: {
      label: 'room.menuMarkUnread',
      icon: CircleDashedIcon,
      disabled: room === null,
      run: () => options.onMarkUnread?.(),
    },
    invite: {
      label: 'room.menuInvite',
      icon: UserPlusIcon,
      disabled: !options.canInvite,
      run: options.onInvite,
    },
    copyMatrixLink: {
      label: 'timeline.copyMatrixLink',
      icon: LinkIcon,
      run: copyLink('matrix'),
    },
    copyExternalLink: {
      label: 'timeline.copyExternalLink',
      icon: GlobeIcon,
      run: copyLink('external'),
    },
    copyId: {
      label: 'room.menuCopyId',
      icon: FingerprintIcon,
      visible: preferences.developerTools,
      run: () => {
        if (room) void copyRoomId(room.room_id);
      },
    },
    settings: { label: 'room.menuSettings', icon: GearIcon, run: options.onSettings },
    jumpToTime: {
      label: 'room.menuJumpToTime',
      icon: ClockCounterClockwiseIcon,
      visible: options.onJumpToTime !== undefined,
      run: () => options.onJumpToTime?.(),
    },
    report: {
      label: isSpace ? 'room.menuReportSpace' : 'room.menuReport',
      icon: FlagIcon,
      destructive: true,
      disabled: room === null,
      run: () => options.onReport?.(),
    },
    leave: {
      label: isSpace ? 'room.menuLeaveSpace' : 'room.menuLeave',
      icon: SignOutIcon,
      destructive: true,
      run: options.onLeave,
    },
  } satisfies Record<string, ActionItem>;
}
