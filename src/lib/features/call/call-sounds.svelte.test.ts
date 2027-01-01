// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { playSound } from '#lib/features/notifications/sound.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import type { CallSession } from './call-session.svelte.js';
import { trackCallSounds } from './call-sounds.svelte.js';

vi.mock('#lib/features/notifications/sound.js', () => ({ playSound: vi.fn() }));

const stopSound = vi.fn();
const roomList = { byId: () => ({ is_direct: true }) } as unknown as RoomList;
let call = $state({
  lifecycle: 'active',
  roomId: '!dm:example.org',
  transport: { participants: [] as string[] },
});
let stop: () => void;

async function settle(): Promise<void> {
  flushSync();
  await Promise.resolve();
  flushSync();
}

beforeEach(() => {
  vi.mocked(playSound).mockReset().mockResolvedValue({ stop: stopSound });
  stopSound.mockReset();
  preferences.outgoingRingback = true;
  call = { lifecycle: 'active', roomId: '!dm:example.org', transport: { participants: [] } };
  stop = $effect.root(() => {
    const session = {
      get lifecycle() {
        return call.lifecycle;
      },
      get roomId() {
        return call.roomId;
      },
      get transport() {
        return call.transport;
      },
    } as unknown as CallSession;
    trackCallSounds(session, roomList);
  });
});

afterEach(() => {
  stop();
});

test('a direct call rings until it is answered and does not ring again when they leave', async () => {
  await settle();
  expect(playSound).toHaveBeenCalledExactlyOnceWith('outgoing_call', { loop: true });

  call.transport.participants = ['@one:example.org'];
  await settle();
  expect(stopSound).toHaveBeenCalledOnce();
  expect(playSound).toHaveBeenLastCalledWith('call_join');

  call.transport.participants = [];
  await settle();
  expect(playSound).toHaveBeenLastCalledWith('call_leave');
  expect(playSound).toHaveBeenCalledTimes(3);
});
