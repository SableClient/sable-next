// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { LocalAudioTrack, RoomEvent, Track, type Room } from 'livekit-client';

import { createLivekitTransport } from './livekit-transport';
import * as voiceFilter from './voice-filter';
import { preferences } from '#lib/settings/preferences.svelte.js';

vi.mock('@sentry/sveltekit', () => ({}));

function roomFixture() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const room = {
    options: { audioCaptureDefaults: {} },
    remoteParticipants: new Map(),
    localParticipant: {
      identity: '@me:example.org',
      isMicrophoneEnabled: true,
      getTrackPublication: () => undefined,
    },
    on(event: RoomEvent, listener: (...args: unknown[]) => void) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return room;
    },
    off(event: RoomEvent, listener: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(listener);
      return room;
    },
    disconnect: vi.fn(() => Promise.resolve()),
    emit(event: RoomEvent, ...args: unknown[]) {
      listeners.get(event)?.forEach((listener) => {
        listener(...args);
      });
    },
  } as unknown as Room & { emit: (event: RoomEvent, ...args: unknown[]) => void };
  return room;
}

afterEach(() => {
  vi.restoreAllMocks();
});

test('reapplies microphone processing when the setting changes mid-call', async () => {
  const previous = preferences.voiceIsolation;
  const previousDevice = preferences.audioInputDevice;
  preferences.audioInputDevice = 'mic';
  preferences.voiceIsolation = false;
  vi.spyOn(voiceFilter, 'microphoneProcessing').mockImplementation(() => ({
    filter: preferences.voiceIsolation,
    constraints: {
      echoCancellation: true,
      noiseSuppression: !preferences.voiceIsolation,
      autoGainControl: true,
    },
  }));
  const filter = {
    name: 'rnnoise',
    init: vi.fn(() => Promise.resolve()),
    restart: vi.fn(() => Promise.resolve()),
    destroy: vi.fn(() => Promise.resolve()),
  };
  const create = vi.spyOn(voiceFilter, 'createMicrophoneProcessor').mockReturnValue(filter);
  let processor: typeof filter | undefined;
  const track = Object.assign(Object.create(LocalAudioTrack.prototype) as LocalAudioTrack, {
    getProcessor: vi.fn(() => processor),
    setProcessor: vi.fn((next: typeof filter) => {
      processor = next;
      return Promise.resolve();
    }),
    stopProcessor: vi.fn(() => {
      processor = undefined;
      return Promise.resolve();
    }),
    restartTrack: vi.fn(() => Promise.resolve()),
  });
  const room = roomFixture();
  const transport = createLivekitTransport({ encryptMedia: false, createRoom: () => room });
  try {
    room.emit(RoomEvent.LocalTrackPublished, { track, source: Track.Source.Microphone });
    expect(create).not.toHaveBeenCalled();

    preferences.voiceIsolation = true;
    await vi.waitFor(() => {
      expect(track.setProcessor).toHaveBeenCalledWith(filter);
    });
    expect(create).toHaveBeenCalledWith(true);
    expect(track.restartTrack).toHaveBeenCalledWith(
      expect.objectContaining({ noiseSuppression: false })
    );
    expect(room.options.audioCaptureDefaults).toMatchObject({
      deviceId: 'mic',
      noiseSuppression: false,
    });

    preferences.voiceIsolation = false;
    await vi.waitFor(() => {
      expect(track.stopProcessor).toHaveBeenCalledOnce();
    });
    await vi.waitFor(() => {
      expect(track.restartTrack).toHaveBeenLastCalledWith(
        expect.objectContaining({ noiseSuppression: true })
      );
    });
    expect(track.setProcessor).toHaveBeenCalledOnce();
  } finally {
    preferences.voiceIsolation = previous;
    preferences.audioInputDevice = previousDevice;
    await transport.disconnect();
  }
});
