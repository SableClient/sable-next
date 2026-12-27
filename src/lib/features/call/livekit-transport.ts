import { dequal } from 'dequal';
import {
  AudioPresets,
  ConnectionQuality,
  ConnectionState,
  LocalAudioTrack,
  LocalVideoTrack,
  Room as LivekitRoom,
  type ScreenShareCaptureOptions,
  type TrackPublishOptions,
  type LocalParticipant,
  type RemoteParticipant,
  CryptorError,
  CryptorErrorReason,
  DisconnectReason,
  RoomEvent,
  Track,
  type TrackPublication,
} from 'livekit-client';

import {
  captureScreenAudio,
  screenAudioFromDisplay,
  screenAudioSupported,
  stopScreenAudio,
  unmuteScreenAudio,
} from '#lib/platform/screen-audio.js';
import type { ScreenAudioChoice } from '#lib/platform/screen-audio-stream.js';
import { electronBridge } from '#lib/platform/electron.js';
import { i18n } from '#lib/i18n.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import type {
  CallConnectionQuality,
  CallEncryptionKey,
  CallParticipant,
  CallTrack,
  CallTransport,
  CallTransportConnectOptions,
  CallTransportState,
} from './call-transport';
import { idleTransportState, ignoreError, ScreenAudioError } from './call-transport';
import { MatrixKeyProvider } from './key-provider';
import { followMicrophoneVolume, followSetting } from './microphone-volume.svelte';
import {
  createMicrophoneProcessor,
  microphoneProcessing,
  type MicrophoneProcessing,
} from './voice-filter';
import { createVoiceActivity } from './voice-activity';
import {
  resolveVideoCodec,
  screenCaptureOptions,
  videoPublishOptions,
  videoResolution,
} from './video-quality';
import { isExpectedDeviceError, type CallTelemetry } from './call-telemetry';
import { routeLivekitLogs } from './livekit-logging';

const qualityOf = (quality: ConnectionQuality): CallConnectionQuality => {
  switch (quality) {
    case ConnectionQuality.Excellent:
      return 'excellent';
    case ConnectionQuality.Good:
      return 'good';
    case ConnectionQuality.Poor:
      return 'poor';
    case ConnectionQuality.Lost:
      return 'lost';
    default:
      return 'unknown';
  }
};

const trackOf = (publication: TrackPublication | undefined): CallTrack | undefined =>
  publication && {
    id: publication.trackSid,
    muted: publication.isMuted,
    subscribed: publication.isSubscribed,
  };

const participantOf = (
  participant: LocalParticipant | RemoteParticipant,
  speaking = participant.isSpeaking
): CallParticipant => ({
  identity: participant.identity,
  camera: trackOf(participant.getTrackPublication(Track.Source.Camera)),
  screenShare: trackOf(participant.getTrackPublication(Track.Source.ScreenShare)),
  screenShareAudio: trackOf(participant.getTrackPublication(Track.Source.ScreenShareAudio)),
  microphone: trackOf(participant.getTrackPublication(Track.Source.Microphone)),
  connectionQuality: qualityOf(participant.connectionQuality),
  speaking,
});

const selfOf = (participant: LocalParticipant, speaking?: boolean): CallParticipant => ({
  ...participantOf(participant, speaking),
  local: true,
});

export type LivekitTransport = CallTransport & {
  readonly room: LivekitRoom;
  readonly keyProvider: MatrixKeyProvider | undefined;
};

export type LivekitTransportOptions = {
  encryptMedia: boolean;
  publishMedia?: boolean;
  ownIdentity?: string;
  telemetry?: Pick<CallTelemetry, 'step' | 'event' | 'failure' | 'degraded'>;
  telemetryAttributes?: Record<string, string | number | boolean>;
  createRoom?: (options: ConstructorParameters<typeof LivekitRoom>[0]) => LivekitRoom;
  createWorker?: () => Worker;
};

const fixesKeyframes = (): boolean => {
  const platform = electronBridge()?.platform;
  return (platform === 'linux' || platform === 'freebsd') && preferences.hardwareVideoEncode;
};

const defaultWorker = (): Worker =>
  fixesKeyframes()
    ? new Worker(new URL('../../../worker/call-e2ee.worker.ts', import.meta.url), {
        type: 'module',
      })
    : new Worker(new URL('livekit-client/e2ee-worker', import.meta.url), { type: 'module' });

// Senders keep using their previous key for a few seconds after rotating.
const MISSING_KEY_GRACE_MS = 10_000;

const encryptionFaultOf = (error: unknown): 'missing_key' | 'invalid_key' | 'error' => {
  if (error instanceof CryptorError) {
    if (error.reason === CryptorErrorReason.MissingKey) return 'missing_key';
    if (error.reason === CryptorErrorReason.InvalidKey) return 'invalid_key';
    return 'error';
  }
  if (!(error instanceof Error)) return 'error';
  if (error.message.startsWith('MissingKey: ')) return 'missing_key';
  if (error.message.startsWith('InvalidKey: ')) return 'invalid_key';
  return 'error';
};

const SCREEN_AUDIO_PUBLISH: TrackPublishOptions = {
  audioPreset: AudioPresets.musicHighQualityStereo,
  forceStereo: true,
  dtx: false,
  red: false,
};

const DISPLAY_AUDIO_CAPTURE: ScreenShareCaptureOptions = {
  audio: {
    channelCount: 2,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    restrictOwnAudio: true,
  },
  systemAudio: 'include',
};

export function createLivekitTransport(options: LivekitTransportOptions): LivekitTransport {
  routeLivekitLogs();
  const keyProvider = options.encryptMedia ? new MatrixKeyProvider() : undefined;
  const worker = keyProvider ? (options.createWorker ?? defaultWorker)() : undefined;
  let videoWorker: Worker | undefined;
  const fixSenderKeyframes = (publication: TrackPublication): void => {
    const track = publication.track;
    if (keyProvider || !fixesKeyframes() || !(track instanceof LocalVideoTrack)) return;
    if (track.codec !== 'h264' || !track.sender) return;
    videoWorker ??= new Worker(new URL('../../../worker/call-video.worker.ts', import.meta.url), {
      type: 'module',
    });
    track.sender.transform = new RTCRtpScriptTransform(videoWorker);
  };
  let microphone = microphoneProcessing();
  const microphoneCapture = ({ constraints }: MicrophoneProcessing) => ({
    ...constraints,
    ...(preferences.audioInputDevice ? { deviceId: preferences.audioInputDevice } : {}),
  });
  const cameraCapture = () => ({
    ...(preferences.videoInputDevice ? { deviceId: preferences.videoInputDevice } : {}),
    ...(preferences.callCameraResolution !== 'auto'
      ? { resolution: videoResolution(preferences.callCameraResolution) }
      : {}),
  });
  let av1Reported = false;
  const videoCodec = (codec: Parameters<typeof resolveVideoCodec>[0]) => {
    if (options.encryptMedia && codec === 'av1' && !av1Reported) {
      av1Reported = true;
      toasts.info(i18n.t('settings.callAv1Unencryptable'));
    }
    return resolveVideoCodec(codec, options.encryptMedia);
  };
  const cameraPublish = async () =>
    videoPublishOptions(
      'camera',
      preferences.callCameraBitrate,
      await videoCodec(preferences.callCameraCodec),
      preferences.callSimulcast
    );
  const screenCapture = (): ScreenShareCaptureOptions =>
    screenCaptureOptions(preferences.callScreenResolution, preferences.callScreenFramerate);
  const screenPublish = async () =>
    videoPublishOptions(
      'screen',
      preferences.callScreenBitrate,
      await videoCodec(preferences.callScreenCodec),
      preferences.callSimulcast,
      preferences.callScreenFramerate
    );

  const room = (options.createRoom ?? ((config) => new LivekitRoom(config)))({
    adaptiveStream: true,
    dynacast: false,
    audioCaptureDefaults: microphoneCapture(microphone),
    videoCaptureDefaults: cameraCapture(),
    ...(preferences.audioOutputDevice
      ? { audioOutput: { deviceId: preferences.audioOutputDevice } }
      : {}),
    ...(keyProvider && worker ? { encryption: { keyProvider, worker } } : {}),
  });

  let state: CallTransportState = idleTransportState();
  const listeners = new Set<(state: CallTransportState) => void>();
  let connected: Promise<void> | undefined;
  let disposed = false;
  const isDisposed = (): boolean => disposed;
  let healthTimer: ReturnType<typeof setTimeout> | undefined;
  let healthGeneration = 0;
  let qualitySnapshot = '';
  const participantIndexes = new WeakMap<object, number>();
  let nextParticipantIndex = 0;
  const missingKeys = new Map<string, { since: number; last: number; reported: boolean }>();

  const fail = (
    stage: string,
    error: unknown,
    attributes: Record<string, string | number | boolean> = {}
  ): void =>
    options.telemetry?.failure(stage, error, { ...options.telemetryAttributes, ...attributes });
  const step = <T>(
    stage: string,
    action: () => Promise<T>,
    attributes: Record<string, string | number | boolean> = {}
  ): Promise<T> =>
    options.telemetry
      ? options.telemetry.step(stage, action, { ...options.telemetryAttributes, ...attributes })
      : action();
  const event = (stage: string, attributes: Record<string, string | number | boolean> = {}): void =>
    options.telemetry?.event(stage, { ...options.telemetryAttributes, ...attributes });

  const mediaCounts = () => {
    let audioPublished = 0;
    let audioSubscribed = 0;
    for (const participant of room.remoteParticipants.values()) {
      const publication = participant.getTrackPublication(Track.Source.Microphone);
      if (publication) {
        audioPublished += 1;
        if (publication.isSubscribed && publication.track) audioSubscribed += 1;
      }
    }
    return { audioPublished, audioSubscribed };
  };

  const keyMatchCount = (): number => {
    const keys = keyProvider?.getKeys() ?? [];
    let matches = 0;
    for (const participant of room.remoteParticipants.values()) {
      if (keys.some((key) => key.participantIdentity === participant.identity)) matches += 1;
    }
    return matches;
  };

  const participantIndex = (participant: RemoteParticipant): number => {
    const existing = participantIndexes.get(participant);
    if (existing !== undefined) return existing;
    const index = nextParticipantIndex++;
    participantIndexes.set(participant, index);
    return index;
  };

  const scheduleHealth = (delay = 10_000): void => {
    if (!options.telemetry || disposed) return;
    const generation = healthGeneration;
    healthTimer = setTimeout(() => {
      healthTimer = undefined;
      void healthSnapshot().finally(() => {
        if (
          !disposed &&
          generation === healthGeneration &&
          room.state !== ConnectionState.Disconnected
        ) {
          scheduleHealth(30_000);
        }
      });
    }, delay);
  };

  const healthSnapshot = async (): Promise<void> => {
    const generation = healthGeneration;
    if (disposed) return;
    const localTrack = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track as
      | { getSenderStats: () => Promise<{ bytesSent?: number } | undefined> }
      | undefined;
    const participants = [...room.remoteParticipants.values()];
    const remoteTracks = participants.map((participant) => {
      const publication = participant.getTrackPublication(Track.Source.Microphone);
      const track = publication?.track as unknown as
        | {
            getReceiverStats: () => Promise<
              | {
                  bytesReceived?: number;
                  totalAudioEnergy?: number;
                  totalSamplesDuration?: number;
                }
              | undefined
            >;
          }
        | undefined;
      return { participant, publication, track, index: participantIndex(participant) };
    });
    const [sender, ...receivers] = await Promise.all([
      localTrack?.getSenderStats().catch((error: unknown) => {
        fail('call.media.health.sender_stats', error);
        return undefined;
      }),
      ...remoteTracks.map(({ track, index }) =>
        typeof track?.getReceiverStats === 'function'
          ? track.getReceiverStats().catch((error: unknown) => {
              fail('call.media.health.receiver_stats', error, { 'call.participant_index': index });
              return undefined;
            })
          : Promise.resolve(undefined)
      ),
    ]);
    if (generation !== healthGeneration) return;
    const counts = mediaCounts();
    event('call.media.health', {
      'audio.sender_bytes': sender?.bytesSent ?? 0,
      'audio.receiver_bytes': receivers.reduce(
        (total, stats) => total + (stats?.bytesReceived ?? 0),
        0
      ),
      'audio.sender_stats_available': sender ? 1 : 0,
      'audio.receiver_stats_available': receivers.filter(Boolean).length,
      'audio.microphone_requested': state.microphoneEnabled,
      'audio.microphone_effective': room.localParticipant.isMicrophoneEnabled,
      'audio.subscribed_track_count': counts.audioSubscribed,
      'audio.key_matched_participant_count': keyMatchCount(),
      'audio.playback_allowed': room.canPlaybackAudio,
    });
    for (const [position, { participant, publication, index }] of remoteTracks.entries()) {
      const receiver = receivers[position];
      event('call.media.receiver_health', {
        'call.participant_index': index,
        'audio.key_present': (keyProvider?.getKeys() ?? []).some(
          (key) => key.participantIdentity === participant.identity
        ),
        'audio.published': Boolean(publication),
        'audio.subscribed': Boolean(publication?.isSubscribed),
        'audio.muted': Boolean(publication?.isMuted),
        'audio.receiver_stats_available': Boolean(receiver),
        'audio.receiver_bytes': receiver?.bytesReceived ?? 0,
        'audio.receiver_total_audio_energy': receiver?.totalAudioEnergy ?? 0,
        'audio.receiver_total_samples_duration': receiver?.totalSamplesDuration ?? 0,
      });
    }
  };

  const publish = (changes: Partial<CallTransportState>): void => {
    state = { ...state, ...changes };
    const snapshot: CallTransportState = { ...state, participants: [...state.participants] };
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        console.warn('[sable call] state listener failed', error);
      }
    }
  };

  /* Audio the server was told not to send cannot be measured here, so use its speaking state. */
  const speakingOf = (participant: LocalParticipant | RemoteParticipant): boolean =>
    (participant.getTrackPublication(Track.Source.Microphone)?.isEnabled === false
      ? undefined
      : voiceActivity.speaking(participant.identity)) ?? participant.isSpeaking;

  const refuseUnencrypted = (): void => {
    if (!keyProvider) return;
    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if (!publication.isEncrypted && publication.isDesired) publication.setSubscribed(false);
      }
    }
  };

  const syncParticipants = (): void => {
    refuseUnencrypted();
    const participants = [...room.remoteParticipants.values()].map((participant) => ({
      ...participantOf(participant, speakingOf(participant)),
      ...(keyProvider &&
      [...participant.trackPublications.values()].some((publication) => !publication.isEncrypted)
        ? { unencrypted: true }
        : {}),
    }));
    publish({ participants });
    const nextQuality = participants.map((participant) => participant.connectionQuality).join(',');
    if (nextQuality !== qualitySnapshot) {
      qualitySnapshot = nextQuality;
      event('call.media.quality_snapshot', { 'call.participant_count': participants.length });
    }
  };

  let microphoneTrack: LocalAudioTrack | null = null;
  const attaching = new WeakSet<LocalAudioTrack>();
  const attachMicrophone = async (track: LocalAudioTrack, filtered: boolean): Promise<void> => {
    if (track.getProcessor() || attaching.has(track)) return;
    attaching.add(track);
    const processor = createMicrophoneProcessor(filtered);
    try {
      await step(filtered ? 'call.microphone.filter' : 'call.microphone.volume', () =>
        track.setProcessor(processor)
      );
      return;
    } catch {
      void processor.destroy().catch(ignoreError);
    } finally {
      attaching.delete(track);
    }
    if (!filtered) return;
    void track.applyConstraints({ noiseSuppression: true }).catch(ignoreError);
    if (preferences.microphoneVolume !== 1) await attachMicrophone(track, false);
  };
  const stopMicrophoneVolume = followMicrophoneVolume((volume) => {
    if (volume !== 1 && microphoneTrack) void attachMicrophone(microphoneTrack, false);
  });
  const processMicrophone = async (track: LocalAudioTrack): Promise<void> => {
    if (microphone.filter || preferences.microphoneVolume !== 1)
      await attachMicrophone(track, microphone.filter);
  };
  const reprocessMicrophone = async (track: LocalAudioTrack): Promise<void> => {
    await step('call.microphone.reprocess', async () => {
      if (track.getProcessor()) await track.stopProcessor();
      await track.restartTrack(microphoneCapture(microphone));
    });
    if (track === microphoneTrack) await processMicrophone(track);
  };
  let reprocessing = Promise.resolve();
  const stopMicrophoneProcessing = followSetting(microphoneProcessing, (next) => {
    if (dequal(next, microphone)) return;
    microphone = next;
    room.options.audioCaptureDefaults = microphoneCapture(next);
    const track = microphoneTrack;
    if (track)
      reprocessing = reprocessing.then(() => reprocessMicrophone(track)).catch(ignoreError);
  });

  const syncLocal = (): void => {
    publish({
      microphoneEnabled: room.localParticipant.isMicrophoneEnabled,
      cameraEnabled: room.localParticipant.isCameraEnabled,
      screenShareEnabled: room.localParticipant.isScreenShareEnabled,
      self: selfOf(room.localParticipant, speakingOf(room.localParticipant)),
    });
  };

  const voiceActivity = createVoiceActivity(() => {
    syncParticipants();
    syncLocal();
  });

  room
    .on(RoomEvent.ParticipantEncryptionStatusChanged, syncParticipants)
    .on(RoomEvent.ParticipantConnected, syncParticipants)
    .on(RoomEvent.ParticipantDisconnected, syncParticipants)
    .on(RoomEvent.TrackSubscribed, syncParticipants)
    .on(RoomEvent.TrackUnsubscribed, syncParticipants)
    .on(RoomEvent.TrackPublished, syncParticipants)
    .on(RoomEvent.TrackUnpublished, syncParticipants)
    .on(RoomEvent.TrackMuted, syncParticipants)
    .on(RoomEvent.TrackUnmuted, syncParticipants)
    .on(RoomEvent.ConnectionQualityChanged, syncParticipants)
    .on(RoomEvent.ActiveSpeakersChanged, syncParticipants)
    .on(RoomEvent.ActiveSpeakersChanged, syncLocal)
    .on(RoomEvent.LocalTrackPublished, syncLocal)
    .on(RoomEvent.LocalTrackPublished, fixSenderKeyframes)
    .on(RoomEvent.LocalTrackUnpublished, syncLocal)
    .on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
      if (publication.source === Track.Source.Microphone && publication.isSubscribed)
        voiceActivity.watch(participant.identity, track);
    })
    .on(RoomEvent.TrackUnsubscribed, (_track, publication, participant) => {
      if (publication.source === Track.Source.Microphone)
        voiceActivity.unwatch(participant.identity);
    })
    .on(RoomEvent.LocalTrackUnpublished, (publication) => {
      if (publication.source === Track.Source.Microphone)
        voiceActivity.unwatch(room.localParticipant.identity);
      if (publication.source === Track.Source.ScreenShare) void stopSharingAudio();
      if (publication.track === microphoneTrack) microphoneTrack = null;
    })
    .on(RoomEvent.TrackMuted, syncLocal)
    .on(RoomEvent.TrackUnmuted, syncLocal)
    .on(RoomEvent.Reconnecting, () => {
      publish({ connection: 'reconnecting' });
      event('call.connection.reconnecting');
    })
    .on(RoomEvent.SignalReconnecting, () => {
      event('call.connection.signal_reconnecting');
    })
    .on(RoomEvent.Reconnected, () => {
      publish({ connection: 'connected' });
      event('call.connection.reconnected');
    })
    .on(RoomEvent.Disconnected, (reason) => {
      missingKeys.clear();
      voiceActivity.dispose();
      void stopSharingAudio();
      const disconnectReason = reason === undefined ? 'UNKNOWN' : DisconnectReason[reason];
      publish({ connection: 'disconnected', participants: [], disconnectReason });
      event('call.connection.disconnected', { 'call.disconnect_reason': disconnectReason });
      healthGeneration += 1;
      if (healthTimer) clearTimeout(healthTimer);
      healthTimer = undefined;
    })
    .on(RoomEvent.ConnectionStateChanged, (connectionState) => {
      event('call.connection.state', { 'call.connection_state': connectionState });
    })
    .on(RoomEvent.EncryptionError, (error, participant) => {
      const fault = encryptionFaultOf(error);
      const identity =
        participant?.identity ??
        (error instanceof CryptorError ? error.participantIdentity : undefined) ??
        '';
      const now = Date.now();
      const streak = missingKeys.get(identity);
      if (!streak || now - streak.last > MISSING_KEY_GRACE_MS) {
        missingKeys.set(identity, { since: now, last: now, reported: false });
        event(`call.encryption.${fault}_frame`);
        return;
      }
      streak.last = now;
      if (streak.reported || now - streak.since < MISSING_KEY_GRACE_MS) return;
      streak.reported = true;
      fail(`call.encryption.${fault}`, error);
    })
    .on(RoomEvent.MediaDevicesError, (error) => {
      if (isExpectedDeviceError(error.name)) {
        event('call.media.device_denied', { 'call.error_name': error.name });
        return;
      }
      fail('call.media.device_error', error);
    })
    .on(RoomEvent.TrackSubscriptionFailed, (_trackSid, _participant, reason) => {
      fail('call.media.track_subscription', reason ?? new Error('OperationError'));
    })
    .on(RoomEvent.LocalTrackPublished, (publication) => {
      const track = publication.track;
      if (!(track instanceof LocalAudioTrack)) return;
      if (publication.source !== Track.Source.Microphone) return;
      microphoneTrack = track;
      voiceActivity.watch(room.localParticipant.identity, track);
      void processMicrophone(track);
    })
    .on(RoomEvent.LocalAudioSilenceDetected, () => {
      event('call.media.local_audio_silence');
    })
    .on(RoomEvent.ParticipantConnected, () => {
      event('call.media.participant_count', {
        'call.participant_count': room.remoteParticipants.size,
      });
    })
    .on(RoomEvent.ParticipantDisconnected, (participant) => {
      missingKeys.delete(participant.identity);
      voiceActivity.unwatch(participant.identity);
      event('call.media.participant_count', {
        'call.participant_count': room.remoteParticipants.size,
      });
    });

  const connect = async (connectOptions: CallTransportConnectOptions): Promise<void> => {
    if (isDisposed()) throw new Error('call-cancelled');
    publish({ connection: 'connecting', error: undefined });

    connected = (async () => {
      if (keyProvider) {
        await Promise.all(
          connectOptions.encryptionKeys.map((key) =>
            keyProvider.setKey(key, key.identity === options.ownIdentity)
          )
        );
        await keyProvider.flush();
      }

      const ownIdentity = options.ownIdentity;
      if (keyProvider && ownIdentity) {
        await step('call.encryption.publisher_key', () => keyProvider.waitForOwnKey(ownIdentity));
      }
      if (isDisposed()) throw new Error('call-cancelled');

      await step('call.livekit.connect', () =>
        room.connect(connectOptions.url, connectOptions.token)
      );
      await checkConnection();

      if (keyProvider) await step('call.encryption.enable', () => room.setE2EEEnabled(true));
      await checkConnection();

      if (options.publishMedia !== false) {
        await publishTrack('call.microphone.set', async () => {
          if (connectOptions.microphoneEnabled || !connectOptions.microphoneStandby) {
            return room.localParticipant.setMicrophoneEnabled(connectOptions.microphoneEnabled);
          }
          const [track] = await room.localParticipant.createTracks({ audio: true });
          await track.mute();
          return room.localParticipant.publishTrack(track);
        });
        await publishTrack('call.camera.set', async () =>
          room.localParticipant.setCameraEnabled(
            connectOptions.cameraEnabled,
            cameraCapture(),
            await cameraPublish()
          )
        );
      }

      if (room.state !== ConnectionState.Connected) throw new Error('transport-not-connected');

      publish({ connection: 'connected' });
      syncParticipants();
      syncLocal();
      scheduleHealth();
    })();

    try {
      await connected;
    } catch (error) {
      if (!isDisposed()) fail('call.livekit.connect', error);
      publish({
        connection: 'disconnected',
        error: error instanceof Error ? error.message : 'Could not connect to the call.',
      });
      throw error;
    }
  };

  let screenAudio: LocalAudioTrack | null = null;
  let screenAudioGeneration = 0;
  let screenAudioTask: Promise<boolean> = Promise.resolve(true);

  const stopSharingAudio = (): Promise<void> => {
    screenAudioGeneration += 1;
    const track = screenAudio;
    screenAudio = null;
    if (!track) return Promise.resolve();
    track.stop();
    const cleanup = (async () => {
      await room.localParticipant.unpublishTrack(track, false).catch(ignoreError);
      await stopScreenAudio().catch((error: unknown) => {
        fail('call.screen_share.audio_stop', error);
      });
    })();
    screenAudioTask = Promise.all([screenAudioTask, cleanup]).then(() => true);
    return cleanup;
  };

  const shareAudio = (choice: ScreenAudioChoice | undefined): Promise<boolean> => {
    if (
      !choice ||
      choice.kind === 'none' ||
      !screenAudioSupported() ||
      screenAudioFromDisplay(choice) ||
      screenAudio
    )
      return Promise.resolve(true);
    const generation = screenAudioGeneration;
    screenAudioTask = screenAudioTask.then(async () => {
      if (isDisposed() || generation !== screenAudioGeneration || screenAudio) return true;
      try {
        const captured = await captureScreenAudio(choice);
        if (isDisposed() || generation !== screenAudioGeneration) {
          captured.stop();
          await stopScreenAudio();
          return true;
        }
        const track = new LocalAudioTrack(captured, undefined, true);
        screenAudio = track;
        await room.localParticipant.publishTrack(track, {
          ...SCREEN_AUDIO_PUBLISH,
          source: Track.Source.ScreenShareAudio,
        });
        if (!isDisposed() && generation === screenAudioGeneration && screenAudio === track) {
          await unmuteScreenAudio();
        }
        return true;
      } catch (error) {
        if (isDisposed() || generation !== screenAudioGeneration) return true;
        console.warn('[sable screen audio] sharing failed', error);
        fail('call.screen_share.audio', error);
        await stopSharingAudio();
        return false;
      }
    });
    return screenAudioTask;
  };

  const logScreenAudio = (choice: ScreenAudioChoice | undefined): void => {
    const electron = electronBridge();
    const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)?.track
      ?.mediaStreamTrack;
    console.info('[sable screen audio] sharing', {
      platform: electron?.platform ?? 'web',
      systemVersion: electron?.systemVersion,
      choice: choice?.kind ?? 'browser',
      apps: choice?.kind === 'apps' ? choice.include : undefined,
      route: !screenAudioSupported() || screenAudioFromDisplay(choice) ? 'display' : 'native',
      track: track
        ? { label: track.label, state: track.readyState, settings: track.getSettings() }
        : null,
    });
  };

  const publishTrack = async (stage: string, enable: () => Promise<unknown>): Promise<void> => {
    try {
      await step(stage, enable);
    } catch (error) {
      options.telemetry?.degraded(stage, error, { ...options.telemetryAttributes });
    }
    await checkConnection();
  };

  const checkConnection = async (): Promise<void> => {
    if (disposed) {
      await room.disconnect();
      throw new Error('call-cancelled');
    }
    if (room.state !== ConnectionState.Connected) throw new Error('transport-not-connected');
  };

  return {
    room,
    keyProvider,
    connect,
    disconnect: async () => {
      disposed = true;
      stopMicrophoneVolume();
      stopMicrophoneProcessing();
      voiceActivity.dispose();
      healthGeneration += 1;
      if (healthTimer) clearTimeout(healthTimer);
      healthTimer = undefined;
      try {
        await stopSharingAudio();
        await room.disconnect();
      } finally {
        worker?.terminate();
        videoWorker?.terminate();
        keyProvider?.reset();
        publish({ connection: 'disconnected', participants: [] });
      }
    },
    setMicrophoneEnabled: async (enabled) => {
      if (disposed || options.publishMedia === false) return;
      await step('call.microphone.set', () => room.localParticipant.setMicrophoneEnabled(enabled));
      syncLocal();
    },
    setCameraEnabled: async (enabled) => {
      if (disposed || options.publishMedia === false) return;
      await step('call.camera.set', async () =>
        room.localParticipant.setCameraEnabled(enabled, cameraCapture(), await cameraPublish())
      );
      syncLocal();
    },
    setEncryptionKey: (key: CallEncryptionKey) => {
      if (disposed) return Promise.resolve();
      missingKeys.delete(key.identity);
      return keyProvider?.setKey(key, key.identity === options.ownIdentity) ?? Promise.resolve();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    getState: () => ({ ...state, participants: [...state.participants] }),
    capabilities: {
      screenShare: {
        setEnabled: async (enabled, audio) => {
          if (disposed || options.publishMedia === false) return;
          await step('call.screen_share.set', async () => {
            if (!enabled) return room.localParticipant.setScreenShareEnabled(false);
            const browserAudio = !screenAudioSupported() || screenAudioFromDisplay(audio);
            return room.localParticipant.setScreenShareEnabled(
              true,
              { ...(browserAudio ? DISPLAY_AUDIO_CAPTURE : {}), ...screenCapture() },
              { ...(browserAudio ? SCREEN_AUDIO_PUBLISH : {}), ...(await screenPublish()) }
            );
          });
          const audioShared =
            enabled && room.localParticipant.isScreenShareEnabled ? await shareAudio(audio) : true;
          if (!enabled) await stopSharingAudio();
          if (enabled && room.localParticipant.isScreenShareEnabled) logScreenAudio(audio);
          syncLocal();
          if (
            enabled &&
            room.localParticipant.isScreenShareEnabled &&
            electronBridge()?.platform === 'darwin'
          ) {
            const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)
              ?.track?.mediaStreamTrack;
            if (!track || track.readyState === 'ended') {
              const error = new ScreenAudioError();
              fail('call.screen_share.audio', error);
              throw error;
            }
          }
          if (!audioShared) throw new ScreenAudioError();
        },
      },
    },
  };
}
