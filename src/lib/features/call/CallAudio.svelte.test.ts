// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { RoomEvent, Track, type RemoteTrack, type Room } from 'livekit-client';
import { tick } from 'svelte';

import CallAudio from './CallAudio.svelte';
import CallAudioHarness from './CallAudioHarness.test.svelte';
import CallAudioUpdatesHarness from './CallAudioUpdatesHarness.test.svelte';
import { preferences } from '#lib/settings/preferences.svelte.js';
import * as voiceFilter from './voice-filter';
import {
  effectiveVolume,
  screenVolumeKey,
  setOutputVolume,
  setParticipantVolume,
} from './participant-volumes.svelte.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type FakeRoom = {
  room: Room;
  emit: (event: RoomEvent, ...args: unknown[]) => void;
  listenerCount: (event: RoomEvent) => number;
  setPlaybackAllowed: (allowed: boolean) => void;
};

function fakeTrack(sid: string) {
  const element = document.createElement('audio');
  return {
    kind: Track.Kind.Audio,
    sid,
    attach: vi.fn(() => element),
    detach: vi.fn(),
  } as unknown as RemoteTrack & {
    attach: ReturnType<typeof vi.fn>;
    detach: ReturnType<typeof vi.fn>;
  };
}

const fakePublication = () => ({ isSubscribed: true, setEnabled: vi.fn() });

function fakeRoom(initialTrack?: RemoteTrack): FakeRoom {
  const listeners = new Map<RoomEvent, Set<(...args: unknown[]) => void>>();
  let playbackAllowed = true;
  const published = new Set<Track.Source>();
  const room = {
    remoteParticipants: new Map([
      [
        'participant',
        {
          identity: 'participant',
          published,
          getTrackPublication: (source: Track.Source) => (published.has(source) ? {} : undefined),
          audioTrackPublications: new Map([
            ['publication', { ...fakePublication(), track: initialTrack }],
          ]),
        },
      ],
    ]),
    get canPlaybackAudio() {
      return playbackAllowed;
    },
    on(event: RoomEvent, listener: (...args: unknown[]) => void) {
      let eventListeners = listeners.get(event);
      if (!eventListeners) {
        eventListeners = new Set();
        listeners.set(event, eventListeners);
      }
      eventListeners.add(listener);
      return room;
    },
    off(event: RoomEvent, listener: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(listener);
      return room;
    },
  } as unknown as Room;

  return {
    room,
    emit: (event, ...args) => {
      listeners.get(event)?.forEach((listener) => {
        listener(...args);
      });
    },
    listenerCount: (event) => listeners.get(event)?.size ?? 0,
    setPlaybackAllowed: (allowed) => {
      playbackAllowed = allowed;
    },
  };
}

test('attaches existing and newly subscribed remote audio and reports playback status', () => {
  const initial = fakeTrack('initial');
  const next = fakeTrack('next');
  const room = fakeRoom(initial);
  const telemetry = { event: vi.fn(), failure: vi.fn() };

  const instance = render(CallAudio, { room: room.room, telemetry });

  expect(initial.attach).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('audio')).toHaveLength(1);
  expect(telemetry.event).toHaveBeenCalledWith('call.audio.playback_status', {
    'audio.playback_allowed': true,
  });

  room.emit(RoomEvent.TrackSubscribed, next, fakePublication(), { identity: 'next' });
  expect(next.attach).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('audio')).toHaveLength(2);

  room.setPlaybackAllowed(false);
  room.emit(RoomEvent.AudioPlaybackStatusChanged);
  expect(telemetry.event).toHaveBeenCalledWith('call.audio.playback_status', {
    'audio.playback_allowed': false,
  });

  instance.unmount();
  expect(initial.detach).toHaveBeenCalledOnce();
  expect(next.detach).toHaveBeenCalledOnce();
  expect(room.listenerCount(RoomEvent.TrackSubscribed)).toBe(0);
  expect(room.listenerCount(RoomEvent.TrackUnsubscribed)).toBe(0);
  expect(room.listenerCount(RoomEvent.AudioPlaybackStatusChanged)).toBe(0);
});

test('does not attach a track that was refused as it was subscribed', () => {
  const room = fakeRoom();
  const refused = fakeTrack('refused');
  render(CallAudio, { room: room.room });

  room.emit(
    RoomEvent.TrackSubscribed,
    refused,
    { ...fakePublication(), isSubscribed: false },
    { identity: 'next' }
  );

  expect(refused.attach).not.toHaveBeenCalled();
});

test('stops a playing track as soon as it is refused', () => {
  const room = fakeRoom();
  const track = fakeTrack('playing');
  const publication = { ...fakePublication(), track };
  render(CallAudio, { room: room.room });
  room.emit(RoomEvent.TrackSubscribed, track, publication, { identity: 'next' });

  room.emit(RoomEvent.TrackSubscriptionStatusChanged, { ...publication, isSubscribed: false });

  expect(track.detach).toHaveBeenCalledOnce();
});

test('updates voice and screen volume for late subscriptions', async () => {
  const room = fakeRoom();
  const identity = 'late-participant';
  const screenKey = screenVolumeKey(identity);
  setOutputVolume(1);
  setParticipantVolume(identity, 1);
  setParticipantVolume(screenKey, 0.6);
  const volumeOf = (identity: string, screen: boolean) =>
    effectiveVolume(screen ? screenVolumeKey(identity) : identity);
  const playback = $state({ deafened: false });
  const instance = render(CallAudio, {
    room: room.room,
    volumeOf,
    get deafened() {
      return playback.deafened;
    },
  });

  try {
    const voice = fakeTrack('late');
    const sharedAudio = Object.assign(fakeTrack('late-screen'), {
      source: Track.Source.ScreenShareAudio,
    });
    room.emit(RoomEvent.TrackSubscribed, voice, fakePublication(), { identity });
    room.emit(RoomEvent.TrackSubscribed, sharedAudio, fakePublication(), { identity });
    await tick();
    const [element, screenElement] = document.querySelectorAll('audio');
    expect(element.volume).toBe(1);
    expect(screenElement.volume).toBe(0.6);

    setParticipantVolume(identity, 0.4);
    await tick();
    expect(element.volume).toBe(0.4);
    expect(screenElement.volume).toBe(0.6);

    setOutputVolume(0.5);
    await tick();
    expect(element.volume).toBe(0.2);
    expect(screenElement.volume).toBe(0.3);

    setParticipantVolume(screenKey, 0);
    await tick();
    expect(element.volume).toBe(0.2);
    expect(screenElement.volume).toBe(0);

    playback.deafened = true;
    await tick();
    expect(element.muted).toBe(true);
    expect(screenElement.muted).toBe(true);
    playback.deafened = false;
    await tick();
    expect(element.muted).toBe(false);
    expect(element.volume).toBe(0.2);
    expect(screenElement.volume).toBe(0);
    expect(voice.attach).toHaveBeenCalledOnce();
    expect(voice.detach).not.toHaveBeenCalled();
    expect(sharedAudio.attach).toHaveBeenCalledOnce();
  } finally {
    instance.unmount();
    setOutputVolume(1);
    setParticipantVolume(identity, 1);
    setParticipantVolume(screenKey, 1);
  }
});

test('stays muted while deafened when livekit unmutes an element as a participant unmutes (#1159)', async () => {
  const track = fakeTrack('voice');
  const room = fakeRoom(track);
  render(CallAudio, { room: room.room, deafened: true });
  const element = document.querySelector('audio');
  expect(element?.muted).toBe(true);

  if (!element) throw new Error('no audio element');
  element.muted = false;
  element.dispatchEvent(new Event('volumechange'));
  await tick();

  expect(element.muted).toBe(true);
});

test('asks the server to stop sending audio while deafened, and to resume after (#2086)', async () => {
  const room = fakeRoom();
  const playback = $state({ deafened: true });
  render(CallAudio, {
    room: room.room,
    get deafened() {
      return playback.deafened;
    },
  });
  const publication = fakePublication();
  room.emit(RoomEvent.TrackSubscribed, fakeTrack('voice'), publication, { identity: 'next' });
  expect(publication.setEnabled).toHaveBeenLastCalledWith(false);

  playback.deafened = false;
  await tick();
  expect(publication.setEnabled).toHaveBeenLastCalledWith(true);
});

test('leaves a released element alone when livekit recycles it for the next call (#1468)', () => {
  const track = fakeTrack('voice');
  const instance = render(CallAudio, { room: fakeRoom(track).room });
  const element = document.querySelector('audio');
  if (!element) throw new Error('no audio element');
  instance.unmount();

  element.muted = true;
  element.dispatchEvent(new Event('volumechange'));

  expect(element.muted).toBe(true);
});

test('amplifies a participant above full volume through a gain node', async () => {
  const source = { connect: vi.fn((node: AudioNode) => node), disconnect: vi.fn() };
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const context = {
    destination: {},
    createMediaStreamSource: vi.fn(() => source),
    createGain: vi.fn(() => gain),
    resume: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
  };
  const AudioContext = vi.fn(function () {
    return context;
  });
  vi.stubGlobal('AudioContext', AudioContext);
  vi.stubGlobal('MediaStream', vi.fn());
  const playback = $state({ volume: 1 });

  const instance = render(CallAudio, {
    room: fakeRoom(fakeTrack('voice')).room,
    volumeOf: () => playback.volume,
  });
  const element = document.querySelector('audio');
  expect(AudioContext).not.toHaveBeenCalled();

  playback.volume = 1.5;
  await tick();
  expect(AudioContext).toHaveBeenCalledOnce();
  expect(source.connect).toHaveBeenCalledWith(gain);
  expect(gain.gain.value).toBe(1.5);
  expect(element?.muted).toBe(true);

  playback.volume = 0.5;
  await tick();
  expect(gain.gain.value).toBe(0.5);

  instance.unmount();
  expect(gain.disconnect).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

test('plays a shared screen at its own volume, apart from the voice', () => {
  const voice = fakeTrack('voice');
  const room = fakeRoom(voice);
  const screenAudio = Object.assign(fakeTrack('screen'), {
    source: Track.Source.ScreenShareAudio,
  });

  render(CallAudio, {
    room: room.room,
    volumeOf: (_identity: string, screen: boolean) => (screen ? 0.25 : 0.8),
  });
  room.emit(RoomEvent.TrackSubscribed, screenAudio, fakePublication(), { identity: 'participant' });

  const [voiceElement, screenElement] = document.querySelectorAll('audio');
  expect(voiceElement.volume).toBe(0.8);
  expect(screenElement.volume).toBe(0.25);
});

test('plays a voice at its own volume on an element livekit recycled from a screen share', async () => {
  const room = fakeRoom();
  const screenAudio = Object.assign(fakeTrack('screen'), {
    source: Track.Source.ScreenShareAudio,
  });
  const element = screenAudio.attach();
  const voice = Object.assign(fakeTrack('voice'), { attach: vi.fn(() => element) });

  render(CallAudio, {
    room: room.room,
    volumeOf: (_identity: string, screen: boolean) => (screen ? 0 : 0.8),
  });
  room.emit(RoomEvent.TrackSubscribed, screenAudio, fakePublication(), { identity: 'participant' });
  room.emit(RoomEvent.TrackUnsubscribed, screenAudio);
  room.emit(RoomEvent.TrackSubscribed, voice, fakePublication(), { identity: 'participant' });
  await tick();

  expect(element.volume).toBe(0.8);
});

test('replaces room listeners and tracks with the current room', async () => {
  const firstTrack = fakeTrack('first');
  const secondTrack = fakeTrack('second');
  const first = fakeRoom(firstTrack);
  const second = fakeRoom(secondTrack);

  render(CallAudioHarness, { first: first.room, second: second.room });

  expect(firstTrack.attach).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole('button', { name: 'replace' }));

  expect(firstTrack.detach).toHaveBeenCalledOnce();
  expect(secondTrack.attach).toHaveBeenCalledOnce();
  expect(first.listenerCount(RoomEvent.TrackSubscribed)).toBe(0);
  expect(second.listenerCount(RoomEvent.TrackSubscribed)).toBe(1);
});

test('keeps audio attached across participant updates', async () => {
  const track = fakeTrack('voice');
  const room = fakeRoom(track);
  const user = userEvent.setup();
  const instance = render(CallAudioUpdatesHarness, { room: room.room });

  for (let update = 0; update < 5; update += 1) {
    await user.click(screen.getByRole('button', { name: 'update participants' }));
  }

  expect(track.attach).toHaveBeenCalledOnce();
  expect(track.detach).not.toHaveBeenCalled();
  expect(room.listenerCount(RoomEvent.TrackSubscribed)).toBe(1);
  instance.unmount();
  expect(track.detach).toHaveBeenCalledOnce();
});

function stubIncomingFilter() {
  const source = { connect: vi.fn((node: AudioNode) => node), disconnect: vi.fn() };
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const filter = {
    connect: vi.fn((node: AudioNode) => node),
    disconnect: vi.fn(),
    destroy: vi.fn(),
  };
  const bank = {
    context: {
      destination: {},
      createMediaStreamSource: vi.fn(() => source),
      createGain: vi.fn(() => gain),
      resume: vi.fn(() => Promise.resolve()),
    },
    create: vi.fn(() => Promise.resolve(filter)),
    close: vi.fn(),
  };
  vi.spyOn(voiceFilter, 'supportsVoiceFilter').mockReturnValue(true);
  const createBank = vi
    .spyOn(voiceFilter, 'createVoiceFilterBank')
    .mockReturnValue(bank as unknown as voiceFilter.VoiceFilterBank);
  vi.stubGlobal('MediaStream', vi.fn());
  return { source, gain, filter, bank, createBank };
}

test('keeps incoming filters across participant updates', async () => {
  const { source, filter, bank, createBank } = stubIncomingFilter();
  const previousIsolation = preferences.incomingVoiceIsolation;
  preferences.incomingVoiceIsolation = true;

  const track = fakeTrack('voice');
  const room = fakeRoom(track);
  const user = userEvent.setup();
  const instance = render(CallAudioUpdatesHarness, { room: room.room });

  try {
    for (let update = 0; update < 5; update += 1) {
      await user.click(screen.getByRole('button', { name: 'update participants' }));
    }

    expect(createBank).toHaveBeenCalledOnce();
    expect(bank.create).toHaveBeenCalledOnce();
    expect(bank.close).not.toHaveBeenCalled();
    expect(track.detach).not.toHaveBeenCalled();
    expect(document.querySelector('audio')?.muted).toBe(true);
    expect(source.connect).toHaveBeenLastCalledWith(filter);
    const screenAudio = Object.assign(fakeTrack('screen'), {
      source: Track.Source.ScreenShareAudio,
    });
    room.emit(RoomEvent.TrackSubscribed, screenAudio, fakePublication(), {
      identity: 'participant',
    });
    await tick();
    expect(bank.create).toHaveBeenCalledOnce();
    expect(bank.context.createMediaStreamSource).toHaveBeenCalledOnce();
    expect(screenAudio.attach).toHaveBeenCalledOnce();
  } finally {
    instance.unmount();
    preferences.incomingVoiceIsolation = previousIsolation;
  }

  expect(bank.close).toHaveBeenCalledOnce();
  expect(filter.destroy).toHaveBeenCalledOnce();
  expect(filter.disconnect).toHaveBeenCalledOnce();
});

test('skips the incoming filter on a voice that carries a shared screen without its own audio track (#2509)', async () => {
  const { source, gain, filter } = stubIncomingFilter();
  const previousIsolation = preferences.incomingVoiceIsolation;
  preferences.incomingVoiceIsolation = true;
  const room = fakeRoom(fakeTrack('voice'));
  const participant = room.room.remoteParticipants.get('participant') as unknown as {
    published: Set<Track.Source>;
  };
  const publish = (trackSource: Track.Source) => {
    participant.published.add(trackSource);
    room.emit(RoomEvent.TrackPublished, { source: trackSource }, participant);
  };
  const instance = render(CallAudio, { room: room.room });

  try {
    await tick();
    expect(source.connect).toHaveBeenLastCalledWith(filter);

    publish(Track.Source.ScreenShare);
    expect(source.connect).toHaveBeenLastCalledWith(gain);

    publish(Track.Source.ScreenShareAudio);
    expect(source.connect).toHaveBeenLastCalledWith(filter);
  } finally {
    instance.unmount();
    preferences.incomingVoiceIsolation = previousIsolation;
  }
});

test.each(['unsubscribe', 'unmount'])(
  'destroys an incoming filter that finishes loading after %s',
  async (release) => {
    const source = { connect: vi.fn((node: AudioNode) => node), disconnect: vi.fn() };
    const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
    const filter = { connect: vi.fn(), disconnect: vi.fn(), destroy: vi.fn() };
    const pending = Promise.withResolvers<typeof filter>();
    const bank = {
      context: {
        destination: {},
        createMediaStreamSource: vi.fn(() => source),
        createGain: vi.fn(() => gain),
        resume: vi.fn(() => Promise.resolve()),
      },
      create: vi.fn(() => pending.promise),
      close: vi.fn(),
    };
    vi.spyOn(voiceFilter, 'supportsVoiceFilter').mockReturnValue(true);
    vi.spyOn(voiceFilter, 'createVoiceFilterBank').mockReturnValue(
      bank as unknown as voiceFilter.VoiceFilterBank
    );
    vi.stubGlobal('MediaStream', vi.fn());
    const previousIsolation = preferences.incomingVoiceIsolation;
    preferences.incomingVoiceIsolation = true;
    const track = fakeTrack('voice');
    const room = fakeRoom(track);
    const instance = render(CallAudio, { room: room.room });

    try {
      expect(bank.create).toHaveBeenCalledOnce();
      if (release === 'unsubscribe') room.emit(RoomEvent.TrackUnsubscribed, track);
      else instance.unmount();
      pending.resolve(filter);
      await tick();

      expect(filter.destroy).toHaveBeenCalledOnce();
      expect(filter.disconnect).toHaveBeenCalledOnce();
      expect(filter.connect).not.toHaveBeenCalled();
      expect(source.connect).toHaveBeenCalledOnce();
    } finally {
      if (release === 'unsubscribe') instance.unmount();
      preferences.incomingVoiceIsolation = previousIsolation;
    }
  }
);

test('keeps the element audible until the amplifying context is running', async () => {
  const source = { connect: vi.fn((node: AudioNode) => node), disconnect: vi.fn() };
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  let allow = () => {};
  const context = {
    destination: {},
    createMediaStreamSource: vi.fn(() => source),
    createGain: vi.fn(() => gain),
    resume: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          allow = resolve;
        })
    ),
    close: vi.fn(() => Promise.resolve()),
  };
  vi.stubGlobal(
    'AudioContext',
    vi.fn(function () {
      return context;
    })
  );
  vi.stubGlobal('MediaStream', vi.fn());

  const instance = render(CallAudio, {
    room: fakeRoom(fakeTrack('voice')).room,
    volumeOf: () => 1.5,
  });
  const element = document.querySelector('audio');
  await tick();

  expect(element?.muted).toBe(false);
  expect(element?.volume).toBe(1);

  allow();
  await tick();

  expect(element?.muted).toBe(true);
  expect(gain.gain.value).toBe(1.5);
  instance.unmount();
});
