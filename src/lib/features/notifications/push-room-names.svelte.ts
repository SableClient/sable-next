import { onDestroy } from 'svelte';
import { putRoomModes, RoomNameWriter } from '#lib/notifications/room-names.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';

export function trackPushRoomNames(roomList: RoomList): void {
  const roomNames = new RoomNameWriter();

  $effect(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and handed over within the effect
    const names = new Map(
      roomList.rooms
        .filter((room) => room.name !== null)
        .map((room) => [room.room_id, room.name ?? room.room_id])
    );
    if (names.size === 0) return;

    roomNames.remember(names);
  });

  const roomModes = new RoomNameWriter(putRoomModes);

  $effect(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and handed over within the effect
    const modes = new Map(
      roomList.rooms.flatMap((room) => {
        const mode = roomList.notificationMode(room.room_id);
        return mode === null ? [] : [[room.room_id, mode] as const];
      })
    );
    if (modes.size === 0) return;

    roomModes.remember(modes);
  });

  onDestroy(() => {
    roomNames.dispose();
    roomModes.dispose();
  });
}
