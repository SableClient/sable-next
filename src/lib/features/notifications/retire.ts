import {
  dismissNativeReadRoomNotifications,
  dismissNativeRoomNotifications,
} from '#lib/platform/native-notifications.js';

import type { LatestEventView } from '#src/generated/protocol';

import { isRingingCall, type PresentedAlertData } from '#lib/notifications/call-alert.js';
import { roomTag } from './tag';

export async function retireRoomAlerts(userId: string, roomIds: readonly string[]): Promise<void> {
  if (roomIds.length === 0) return;

  await Promise.all([
    dismissNativeRoomNotifications(userId, roomIds),
    closePresented(userId, new Set(roomIds)),
  ]);
}

export const UNLISTED_GRACE_MS = 60_000;

export type ListedLatest = Pick<LatestEventView, 'event_id' | 'timestamp'> | null;

export async function retireReadAlerts(
  userId: string,
  rooms: ReadonlyMap<string, ListedLatest>
): Promise<void> {
  if (rooms.size === 0) return;

  await Promise.all([
    dismissNativeReadRoomNotifications(userId, [...rooms.keys()]),
    closePresented(userId, new Set(rooms.keys()), rooms),
  ]);
}

/** A push can post an alert before this tab syncs its message, so the room list
    reads the room as read until it reaches the alert's event. */
function listReached(data: PresentedAlertData | undefined, latest: ListedLatest): boolean {
  if (typeof data?.eventId !== 'string') return true;
  if (latest?.event_id === data.eventId) return true;
  if (typeof data.postedAt !== 'number') return true;
  if (Date.now() - data.postedAt > UNLISTED_GRACE_MS) return true;
  return (latest?.timestamp ?? 0) >= data.postedAt;
}

async function closePresented(
  userId: string,
  roomIds: ReadonlySet<string>,
  listed?: ReadonlyMap<string, ListedLatest>
): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  const registration = await navigator.serviceWorker.getRegistration().catch((error: unknown) => {
    console.debug('[sable notifications] service worker registration unavailable', error);
    return undefined;
  });
  if (registration === undefined || !('getNotifications' in registration)) return;

  const tags = new Set([...roomIds].map((roomId) => roomTag(userId, roomId)));
  for (const notification of await registration.getNotifications()) {
    const data = notification.data as PresentedAlertData | undefined;
    if (isRingingCall(data)) continue;
    const postedForRoom =
      typeof data?.roomId === 'string' &&
      roomIds.has(data.roomId) &&
      (data.userId === undefined || data.userId === userId);
    if (!postedForRoom && !tags.has(notification.tag)) continue;
    const roomId = typeof data?.roomId === 'string' ? data.roomId : undefined;
    if (listed && roomId !== undefined && !listReached(data, listed.get(roomId) ?? null)) continue;
    notification.close();
  }
}
