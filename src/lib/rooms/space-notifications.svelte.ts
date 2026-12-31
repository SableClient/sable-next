import type {
  NotificationModeView,
  RoomListItemView,
  SpaceNotificationsView,
} from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';

import { i18n } from '#lib/i18n.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import { notificationModeLabels } from './notification-modes.js';

type Modes = ReadonlyMap<string, NotificationModeView>;

class SpaceNotifications {
  #modes = $state.raw<Modes>(new Map());
  #roomModes = $state.raw<Modes>(new Map());
  #exempt = $state.raw<ReadonlySet<string>>(new Set());
  loaded = $state(false);
  #close: (() => void) | undefined;

  /** While this runs, the core gives rooms without a rule of their own their space's mode. */
  start(core: CoreClient): void {
    this.stop();
    this.#close = openView(core, {
      open: () => core.rpc.account.subscribeSpaceNotifications({}),
      select: (event) =>
        event.type === 'space_notifications_view_changed'
          ? { subscription: event.subscription, diffs: [event.notifications] }
          : null,
      opened: ({ notifications }, held) => {
        this.#show(held.at(-1) ?? notifications);
        this.loaded = true;
      },
      update: (changes) => {
        this.#show(changes[changes.length - 1]);
      },
      failed: (error) => {
        console.warn('[sable rooms] space notification modes unavailable', error);
        this.loaded = true;
      },
    });
  }

  stop(): void {
    this.#close?.();
    this.#close = undefined;
    this.#show({ spaces: [], exempt_rooms: [], rooms: [] });
    this.loaded = false;
  }

  #show(view: SpaceNotificationsView): void {
    this.#modes = new Map(view.spaces.map((space) => [space.space_id, space.mode]));
    this.#roomModes = new Map(view.rooms.map((room) => [room.room_id, room.mode]));
    this.#exempt = new Set(view.exempt_rooms);
  }

  modeOf(spaceId: string): NotificationModeView | null {
    return this.#modes.get(spaceId) ?? null;
  }

  /** The mode the room's space sets, whether or not the room follows it. */
  spaceModeFor(roomId: string): NotificationModeView | undefined {
    return this.#roomModes.get(roomId);
  }

  isExempt(roomId: string): boolean {
    return this.#exempt.has(roomId);
  }

  custom(
    rooms: readonly RoomListItemView[]
  ): { room: RoomListItemView; mode: NotificationModeView }[] {
    return rooms.flatMap((room) => {
      if (room.state !== 'joined') return [];
      const own = this.#modes.get(room.room_id);
      if (own !== undefined) return [{ room, mode: own }];
      const rule = room.notification.room;
      const followed = this.isExempt(room.room_id) ? undefined : this.spaceModeFor(room.room_id);
      return rule === null || rule === followed ? [] : [{ room, mode: rule }];
    });
  }
}

export const spaceNotifications = new SpaceNotifications();

export async function setNotificationMode(
  core: CoreClient,
  room: RoomListItemView,
  mode: NotificationModeView | null
): Promise<void> {
  if (room.room_kind !== 'space') {
    await core.rpc.notifications.setRoomNotificationMode({ room_id: room.room_id, mode });
    return;
  }
  const previous = spaceNotifications.modeOf(room.room_id);
  const set = (next: NotificationModeView | null) =>
    core.rpc.account.setSpaceNotification({ space_id: room.room_id, mode: next });
  const count = await set(mode);
  toasts.undoable(
    i18n.t('room.spaceModeApplied', {
      count,
      space: room.display_name,
      mode: i18n.t(mode === null ? 'room.spaceModeDefault' : notificationModeLabels[mode]),
    }),
    {
      label: i18n.t('common.undo'),
      onUndo: () => {
        set(previous).catch((error: unknown) => {
          console.warn('[sable rooms] undoing the space notification mode failed', error);
          toasts.error(i18n.t('errors.actionFailed'));
        });
      },
    }
  );
}
