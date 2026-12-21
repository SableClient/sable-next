import { recordDebugLog } from '#lib/observability/debug-log.svelte.js';
import { nativeCallOwnsAudio } from '#lib/platform/calls.js';
import { isAndroid, isIos } from '#lib/platform/os.js';
import { playIosChime, playNativeChime } from '#lib/platform/native-notifications.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { type NotificationChime, type RangePreference } from '#lib/settings/definitions.js';

import QuickLRU from 'quick-lru';

import { CUSTOM_CHIME_MAX_BYTES, CUSTOM_CHIME_MAX_SECONDS } from './custom-chime.js';
import { loadCustomChime } from './custom-chime-store.js';

export type NotificationSounds = {
  notification: { path: string; volumePreference: RangePreference };
  camera_off: { path: string; volumePreference: RangePreference };
  camera_on: { path: string; volumePreference: RangePreference };
  deafen_off: { path: string; volumePreference: RangePreference };
  deafen_on: { path: string; volumePreference: RangePreference };
  mic_off: { path: string; volumePreference: RangePreference };
  mic_on: { path: string; volumePreference: RangePreference };
  screenshare_start: { path: string; volumePreference: RangePreference };
  screenshare_stop: { path: string; volumePreference: RangePreference };
  incoming_call: { path: string; volumePreference: RangePreference };
  outgoing_call: { path: string; volumePreference: RangePreference };
  call_join: { path: string; volumePreference: RangePreference };
  call_leave: { path: string; volumePreference: RangePreference };
} & Record<`reaction_${ReactionFile}`, { path: string; volumePreference: RangePreference }>;

type ReactionFile =
  | 'baduntss'
  | 'bell'
  | 'cat'
  | 'clap'
  | 'crickets'
  | 'deer'
  | 'dog'
  | 'generic'
  | 'lightbulb'
  | 'party'
  | 'rock'
  | 'wave';

const reaction = (file: ReactionFile) => ({
  path: `/sound/reactions/${file}.webm`,
  volumePreference: 'soundsCallReactionVolume' as const,
});

const SOUNDS: NotificationSounds = {
  notification: { path: '/sound/msg.webm', volumePreference: 'soundsNotificationVolume' },
  camera_off: { path: '/sound/camera_off.webm', volumePreference: 'soundsCameraOffVolume' },
  camera_on: { path: '/sound/camera_on.webm', volumePreference: 'soundsCameraOnVolume' },
  deafen_off: { path: '/sound/deafen_off.webm', volumePreference: 'soundsDeafenOffVolume' },
  deafen_on: { path: '/sound/deafen_on.webm', volumePreference: 'soundsDeafenOnVolume' },
  mic_off: { path: '/sound/mic_off.webm', volumePreference: 'soundsMicOffVolume' },
  mic_on: { path: '/sound/mic_on.webm', volumePreference: 'soundsMicOnVolume' },
  screenshare_start: {
    path: '/sound/screenshare_start.webm',
    volumePreference: 'soundsScreenshareStartVolume',
  },
  screenshare_stop: {
    path: '/sound/screenshare_stop.webm',
    volumePreference: 'soundsScreenshareStopVolume',
  },
  incoming_call: {
    path: '/sound/incoming_call.webm',
    volumePreference: 'soundsIncomingCallVolume',
  },
  outgoing_call: {
    path: '/sound/outgoing_call.webm',
    volumePreference: 'soundsOutgoingCallVolume',
  },
  call_join: { path: '/sound/call_join.webm', volumePreference: 'soundsCallJoinVolume' },
  call_leave: { path: '/sound/call_leave.webm', volumePreference: 'soundsCallLeaveVolume' },
  reaction_baduntss: reaction('baduntss'),
  reaction_bell: reaction('bell'),
  reaction_cat: reaction('cat'),
  reaction_clap: reaction('clap'),
  reaction_crickets: reaction('crickets'),
  reaction_deer: reaction('deer'),
  reaction_dog: reaction('dog'),
  reaction_generic: reaction('generic'),
  reaction_lightbulb: reaction('lightbulb'),
  reaction_party: reaction('party'),
  reaction_rock: reaction('rock'),
  reaction_wave: reaction('wave'),
};

/* All of the sounds are mixed at -6dB, we may want to tweak this */
const GAIN_MODIFIER = 1.0;

const RESUME_STALL_MS = 3000;

let context: AudioContext | undefined;
let playing: AudioBufferSourceNode | undefined;
const sounds = new Map<string, Promise<AudioBuffer>>();

export type NotificationSound = { stop: () => void };

async function soundBytes(
  name: keyof NotificationSounds,
  chime: NotificationChime | undefined
): Promise<ArrayBuffer> {
  if (chime === 'custom') {
    const custom = await loadCustomChime();
    if (custom) return custom;
  }
  return (await fetch(SOUNDS[name].path)).arrayBuffer();
}

function load(
  name: keyof NotificationSounds,
  audioContext: BaseAudioContext
): Promise<AudioBuffer> {
  const chime = name === 'notification' ? preferences.notificationChime : undefined;
  const key = chime === undefined ? name : `${name}:${chime}`;
  let sound = sounds.get(key);
  if (!sound) {
    sound = soundBytes(name, chime).then((bytes) => audioContext.decodeAudioData(bytes));
    sounds.set(key, sound);
    sound.catch(() => sounds.delete(key));
  }
  return sound;
}

const customChimeListeners = new Set<() => void>();

/** Drops the decoded copy so the next chime reads the file in the store. */
export function forgetCustomChime(): void {
  sounds.delete('notification:custom');
  for (const listener of customChimeListeners) listener();
}

export function onCustomChimeForgotten(listener: () => void): () => void {
  customChimeListeners.add(listener);
  return () => {
    customChimeListeners.delete(listener);
  };
}

export async function notificationChimeBuffer(): Promise<AudioBuffer | null> {
  if (preferences.notificationChime === 'none') return null;
  return load('notification', new OfflineAudioContext(1, 1, 48_000));
}

async function start(
  name: keyof NotificationSounds,
  options: { exclusive: boolean; loop?: boolean }
): Promise<AudioBufferSourceNode | null> {
  if (nativeCallOwnsAudio()) {
    recordDebugLog('debug', 'notification', 'sound', 'skipped', { native_call: true });
    return null;
  }
  if (name === 'notification' && preferences.notificationChime === 'none') return null;
  const audioContext = (context ??= new AudioContext());
  try {
    const buffer = await load(name, audioContext);
    if (options.exclusive && (context !== audioContext || playing !== undefined)) {
      recordDebugLog('debug', 'notification', 'sound', 'skipped', {
        replaced: context !== audioContext,
        playing: playing !== undefined,
      });
      return null;
    }
    if (audioContext.state !== 'running') {
      recordDebugLog('debug', 'notification', 'sound', 'resuming', { state: audioContext.state });
      const stalled = setTimeout(() => {
        console.warn('[sable notification sound] resume stalled', audioContext.state);
      }, RESUME_STALL_MS);
      try {
        await audioContext.resume();
      } finally {
        clearTimeout(stalled);
      }
    }
    if (context !== audioContext) {
      if (options.exclusive) return null;
      throw new Error('AudioContext was changed mid-playback');
    }

    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = options.loop ?? false;
    const gain = audioContext.createGain();
    gain.gain.value = preferences[SOUNDS[name].volumePreference] * GAIN_MODIFIER;
    source.connect(gain).connect(audioContext.destination);
    playing = source;
    source.addEventListener('ended', () => {
      if (playing === source) playing = undefined;
    });
    source.start();
    recordDebugLog('debug', 'notification', 'sound', 'started', {
      state: audioContext.state,
      volume: gain.gain.value,
    });
    return source;
  } catch (error) {
    if (context === audioContext) {
      context = undefined;
      playing = undefined;
    }
    if (audioContext.state !== 'closed') void audioContext.close();
    throw error;
  }
}

const clips = new QuickLRU<string, Promise<AudioBuffer>>({ maxSize: 32 });

function loadClip(
  url: string,
  bytes: () => Promise<Uint8Array<ArrayBuffer>>,
  audioContext: AudioContext
): Promise<AudioBuffer> {
  let clip = clips.get(url);
  if (!clip) {
    clip = bytes()
      .then((data) => {
        if (data.byteLength > CUSTOM_CHIME_MAX_BYTES) throw new Error('reaction sound too large');
        return audioContext.decodeAudioData(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        );
      })
      .then((buffer) => {
        if (buffer.duration > CUSTOM_CHIME_MAX_SECONDS) {
          throw new Error('reaction sound too long');
        }
        return buffer;
      });
    clips.set(url, clip);
    const loading = clip;
    loading.catch(() => {
      if (clips.get(url) === loading) clips.delete(url);
    });
  }
  return clip;
}

export async function playReactionClip(
  url: string,
  bytes: () => Promise<Uint8Array<ArrayBuffer>>
): Promise<void> {
  if (nativeCallOwnsAudio()) return;
  const audioContext = (context ??= new AudioContext());
  const buffer = await loadClip(url, bytes, audioContext);
  if (audioContext.state !== 'running') await audioContext.resume();
  if (context !== audioContext) return;
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  const gain = audioContext.createGain();
  gain.gain.value = preferences.soundsCallReactionVolume * GAIN_MODIFIER;
  source.connect(gain).connect(audioContext.destination);
  source.start();
}

/** Closes the shared context, which otherwise keeps the WebView holding the audio session. */
export function releaseNotificationAudio(): void {
  const current = context;
  context = undefined;
  playing = undefined;
  if (current && current.state !== 'closed') void current.close().catch(() => {});
}

/** On the web, skipped while another sound is playing. */
export async function playNotificationSound(name: keyof NotificationSounds): Promise<void> {
  if (name === 'notification' && isAndroid()) {
    await playNativeChime(preferences[SOUNDS[name].volumePreference] * GAIN_MODIFIER);
    return;
  }
  // A system sound, so the ringer switch mutes it.
  if (name === 'notification' && isIos()) {
    if (nativeCallOwnsAudio() || preferences[SOUNDS[name].volumePreference] === 0) return;
    await playIosChime();
    return;
  }
  await start(name, { exclusive: true });
}

export async function playSound(
  name: keyof NotificationSounds,
  options: { blocking?: boolean; loop?: boolean } = {}
): Promise<NotificationSound> {
  const source = await start(name, { exclusive: false, loop: options.loop });
  if (!source) return { stop: () => {} };
  if (options.blocking) await new Promise((resolve) => (source.onended = resolve));
  return {
    stop: () => {
      source.stop();
    },
  };
}
