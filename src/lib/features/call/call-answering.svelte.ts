import { goto } from '$app/navigation';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { endOrphanedNativeCall } from '#lib/platform/calls.js';
import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
import { roomSectionPath } from '#lib/rooms/permalink.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import type { CallSession } from './call-session.svelte.js';
import { IncomingCalls, type IncomingCall, type SystemAnswer } from './incoming-calls.svelte.js';
import { SystemCalls } from './system-calls.svelte.js';

export class CallAnswering {
  readonly incoming: IncomingCalls;
  readonly #system: SystemCalls;

  constructor(
    private readonly core: CoreClient,
    private readonly roomList: RoomList,
    private readonly session: CallSession
  ) {
    this.#system = new SystemCalls(session);
    this.incoming = new IncomingCalls(
      core,
      (answer) => void this.#joinSystemAnswer(answer),
      (uuid) => {
        this.#system.ended(uuid);
      }
    );
  }

  track(): void {
    this.#system.track();
    void endOrphanedNativeCall();
    $effect(() => {
      if (this.core.status !== 'ready') return;
      return this.incoming.start();
    });
  }

  async accept(call: IncomingCall): Promise<void> {
    this.incoming.accept(call);
    void this.#join(call.roomId, call.hasVideo);
    await afterOverlayPops();
    await this.#openRoom(call.roomId);
  }

  readonly fromNotification = (
    roomId: string,
    eventId: string | null,
    outcome: 'answer' | 'decline'
  ): void => {
    const known = this.incoming.calls.find((call) => call.notificationEventId === eventId);
    if (known) {
      if (outcome === 'answer') void this.accept(known);
      else void this.incoming.decline(known);
      return;
    }
    if (outcome === 'decline') {
      if (eventId !== null) {
        void this.core.rpc.calls
          .decline({ room_id: roomId, notification_event_id: eventId })
          .catch((error: unknown) => {
            console.warn('[sable call] call not declined', error);
          });
      }
      return;
    }
    void this.#openRoom(roomId);
    void this.#join(roomId, false);
  };

  async #joinSystemAnswer({ uuid, callId, roomId, hasVideo }: SystemAnswer): Promise<void> {
    void this.#openRoom(roomId);
    await this.#system.answer(uuid, callId, roomId, () => this.#join(roomId, hasVideo));
  }

  #join(roomId: string, camera: boolean): Promise<void> {
    return this.session.switchTo(roomId, { microphone: !preferences.callMicrophoneMuted, camera });
  }

  #openRoom(roomId: string): Promise<void> {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
    return goto(roomSectionPath(this.roomList.rooms, roomId));
  }
}
