import { onDestroy, tick } from 'svelte';
import { on } from 'svelte/events';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { i18n } from '#lib/i18n.js';
import { parseWorkerMessage } from '#lib/notifications/worker-message.js';
import {
  alertsNatively,
  watchNativeNotificationActions,
  watchNativeNotificationClicks,
  type NativeNotificationTarget,
} from '#lib/platform/native-notifications.js';
import { hostsServiceWorker } from '#lib/platform/service-worker.js';
import { InviteActions } from '#lib/rooms/invites.svelte.js';
import { roomSectionPath } from '#lib/rooms/permalink.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';
import {
  callNotificationAction,
  inviteNotificationAction,
  NativeNotificationOpener,
  performNotificationAction,
  selectNotificationAccount,
  type NativeNotificationOpen,
} from './native-actions.js';
import { trackNotificationOpening } from './notification-opening.svelte.js';

const NOTIFIED_ROOM_WAIT_MS = 10_000;

export class NotificationRouter {
  private readonly opener: NativeNotificationOpener;
  private pushedRoom = $state<{
    roomId: string;
    userId: string | null;
    eventId: string | null;
  } | null>(null);

  constructor(
    private readonly core: CoreClient,
    private readonly roomList: RoomList,
    private readonly answerCall: (
      roomId: string,
      eventId: string | null,
      outcome: 'answer' | 'decline'
    ) => void
  ) {
    this.opener = new NativeNotificationOpener(core);
  }

  track(): void {
    onDestroy(() => {
      this.opener.cancel();
    });

    $effect(() => {
      if (!hostsServiceWorker()) return;

      return on(navigator.serviceWorker, 'message', (event) => {
        const message = parseWorkerMessage((event as MessageEvent).data);
        if (message?.type === 'sable:open-invites') {
          void selectNotificationAccount(this.core, message.userId ?? '')
            .then(() => goto(resolve('/(app)/inbox')))
            .catch((error: unknown) => {
              console.debug('[sable notifications] invites not opened', error);
            });
          return;
        }
        if (message?.type === 'sable:invite-action') {
          const { roomId, userId, outcome } = message;
          void this.answerInvite(userId, roomId, outcome).catch((error: unknown) => {
            console.debug('[sable notifications] invite not answered', error);
          });
          return;
        }
        if (message?.type === 'sable:call-action') {
          const outcome = message.outcome;
          void this.openTarget(
            { userId: message.userId, roomId: message.roomId, eventId: message.eventId },
            (roomId, eventId) => {
              this.answerCall(roomId, eventId, outcome);
            }
          ).catch((error: unknown) => {
            console.debug('[sable notifications] call not answered', error);
          });
          return;
        }
        if (message?.type === 'sable:open-room') {
          this.pushedRoom = {
            roomId: message.roomId,
            userId: message.userId,
            eventId: message.eventId,
          };
        }
      });
    });

    $effect(() => {
      if (this.core.status !== 'ready' || this.pushedRoom === null) return;

      const { roomId, userId, eventId } = this.pushedRoom;
      this.pushedRoom = null;
      const notifiedUser = userId ?? this.core.session?.user_id;
      if (!notifiedUser) return;
      this.open({ userId: notifiedUser, roomId, eventId });
    });

    $effect(() => {
      if (this.core.status !== 'ready' || !alertsNatively()) return;

      const controller = new AbortController();

      for (const watching of [
        watchNativeNotificationActions((action) => {
          const invite = inviteNotificationAction(action);
          if (invite !== null) {
            void this.answerInvite(action.userId, action.roomId, invite).catch((error: unknown) => {
              console.debug('[sable notifications] invite not answered', error);
            });
            return;
          }
          const call = callNotificationAction(action);
          if (call !== null) {
            void this.openTarget(action, (roomId, eventId) => {
              this.answerCall(roomId, eventId, call);
            }).catch((error: unknown) => {
              console.debug('[sable notifications] call not answered', error);
            });
            return;
          }
          void performNotificationAction(this.core, action).catch((error: unknown) => {
            console.debug('[sable notifications] action not performed', error);
          });
        }, controller.signal),
        watchNativeNotificationClicks((target) => {
          this.open(target);
        }, controller.signal),
      ]) {
        void watching.catch((error: unknown) => {
          console.debug('[sable notifications] native listeners not attached', error);
        });
      }

      return () => {
        controller.abort();
        this.opener.cancel();
      };
    });
  }

  open(target: NativeNotificationTarget): void {
    void this.openTarget(target, this.openRoom).catch((error: unknown) => {
      console.warn('[sable notifications] notification not opened', error);
    });
  }

  private async answerInvite(
    userId: string,
    roomId: string,
    outcome: 'accept' | 'decline'
  ): Promise<void> {
    if (!(await selectNotificationAccount(this.core, userId))) return;
    await tick();
    await this.roomList.start();
    await this.roomList.whenListed(roomId, NOTIFIED_ROOM_WAIT_MS);
    const invite = this.roomList.rooms.find((room) => room.room_id === roomId);
    if (invite?.state !== 'invited') return;
    const answers = new InviteActions(this.core, this.roomList);
    if (outcome === 'accept') await answers.accept(invite);
    else answers.decline(invite);
  }

  private async openTarget(
    target: NativeNotificationTarget,
    open: NativeNotificationOpen
  ): Promise<void> {
    const opening = await trackNotificationOpening(this.opener.open(target, open));
    if (opening === 'unknown_account') toasts.error(i18n.t('nav.notificationAccountMissing'));
    if (opening === 'switch_failed') toasts.error(i18n.t('nav.switchAccountFailed'));
  }

  private readonly openRoom = async (
    roomId: string,
    eventId: string | null,
    isCurrent: () => boolean
  ): Promise<void> => {
    await tick();
    if (!isCurrent()) return;
    await this.roomList.start();
    if (!isCurrent()) return;
    await this.roomList.whenListed(roomId, NOTIFIED_ROOM_WAIT_MS);
    if (!isCurrent()) return;
    if (this.roomList.rooms.find((room) => room.room_id === roomId)?.state === 'invited') {
      await goto(resolve('/(app)/inbox'));
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
    await goto(roomSectionPath(this.roomList.rooms, roomId), {
      state: eventId === null ? {} : { notified: eventId },
    });
  };
}
