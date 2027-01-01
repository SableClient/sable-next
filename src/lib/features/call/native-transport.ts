import type {
  NativeCallEncryptionState,
  NativeCallSnapshot,
  NativeCallRemoteParticipant,
} from '@sableclient/tauri-plugin-livekit-mobile';
import { uint8ArrayToBase64 } from 'uint8array-extras';

import { loadNativeCalls, nativeCallCapabilities } from '#lib/platform/calls.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import type { CallTelemetry } from './call-telemetry';

import type {
  CallBackendGrant,
  CallConnectionQuality,
  CallEncryptionKey,
  CallParticipant,
  CallTransport,
  CallTransportConnection,
  CallTransportState,
} from './call-transport';
import { idleTransportState, ignoreError } from './call-transport';
import { followSetting, nativeAudioProcessing } from './microphone-volume.svelte';
import { nativeVideoEncoding } from './video-quality';

type Plugin = NonNullable<Awaited<ReturnType<typeof loadNativeCalls>>>;

const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 30_000;
const ENCRYPTION_GRACE_MS = 10_000;

const encryptionFaultOf = (state: NativeCallEncryptionState): string => {
  if (state === 'missing_key') return 'missing_key';
  if (state === 'decryption_failed') return 'invalid_key';
  if (state === 'unencrypted') return 'unencrypted';
  return 'error';
};

const QUALITIES = new Set<CallConnectionQuality>(['lost', 'poor', 'good', 'excellent']);

const qualityOf = (value: string | undefined): CallConnectionQuality =>
  QUALITIES.has(value as CallConnectionQuality) ? (value as CallConnectionQuality) : 'unknown';

const connectionOf = (state: NativeCallSnapshot['connectionState']): CallTransportConnection => {
  switch (state) {
    case 'connecting':
      return 'connecting';
    case 'connected':
      return 'connected';
    case 'reconnecting':
      return 'reconnecting';
    default:
      return 'disconnected';
  }
};

type NativeParticipant = NativeCallRemoteParticipant & {
  screenShareAudio?: NativeCallRemoteParticipant['microphone'];
};

const participantOf = (participant: NativeParticipant): CallParticipant => ({
  identity: participant.identity,
  camera: participant.camera && {
    id: participant.camera.sid,
    muted: participant.camera.muted,
    subscribed: participant.camera.subscribed,
  },
  screenShare: participant.screenShare && {
    id: participant.screenShare.sid,
    muted: participant.screenShare.muted,
    subscribed: participant.screenShare.subscribed,
  },
  screenShareAudio: participant.screenShareAudio && {
    id: participant.screenShareAudio.sid,
    muted: participant.screenShareAudio.muted,
    subscribed: participant.screenShareAudio.subscribed,
  },
  microphone: participant.microphone && {
    id: participant.microphone.sid,
    muted: participant.microphone.muted,
    subscribed: participant.microphone.subscribed,
  },
  connectionQuality: qualityOf(participant.connectionQuality),
  speaking: participant.speaking === true,
  ...(participant.encryptionState === 'unencrypted' ? { unencrypted: true } : {}),
});

const selfOf = (snapshot: NativeCallSnapshot, identity: string): CallParticipant => ({
  identity,
  local: true,
  camera: snapshot.cameraEnabled ? { id: 'camera', muted: false, subscribed: true } : undefined,
  microphone: { id: 'microphone', muted: !snapshot.microphoneEnabled, subscribed: true },
  connectionQuality: qualityOf(snapshot.localConnectionQuality),
  speaking: snapshot.localSpeaking === true,
});

const stateOf = (snapshot: NativeCallSnapshot, identity: string): CallTransportState => ({
  connection: connectionOf(snapshot.connectionState),
  participants: (snapshot.remoteParticipants ?? []).map(participantOf),
  self: selfOf(snapshot, identity),
  microphoneEnabled: snapshot.microphoneEnabled,
  cameraEnabled: snapshot.cameraEnabled,
  screenShareEnabled: snapshot.screenShareEnabled,
  error: snapshot.lastError?.message,
  errorCode: snapshot.lastError?.code,
  disconnectReason: snapshot.connectionState === 'idle' ? 'CLIENT_INITIATED' : undefined,
});

export type NativeTransport = CallTransport & { readonly callId: string };

export async function createNativeTransport(
  callId: string,
  identity: string,
  callerName?: string,
  telemetry?: Pick<CallTelemetry, 'event' | 'failure'>,
  encrypted = false
): Promise<NativeTransport | null> {
  const plugin: Plugin | null = await loadNativeCalls();
  if (!plugin) return null;
  const supports = await nativeCallCapabilities();

  let state = idleTransportState();
  let revision = -1;
  const listeners = new Set<(state: CallTransportState) => void>();
  let unlisten: (() => void) | undefined;
  let stopAudioProcessing: (() => void) | undefined;
  const queuedKeys: CallEncryptionKey[] = [];
  let connected = false;
  let backendsPending = false;
  let deafened = false;
  let pictureInPicture = false;
  let disposed = false;
  let backends: CallBackendGrant[] = [];
  let publisherId: string | undefined;
  let subscribed: string[] = [];
  let unreachable: string[] = [];
  let latest: NativeCallSnapshot | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = RETRY_FIRST_MS;
  const encryptionFaults = new Map<
    string,
    { state: NativeCallEncryptionState; timer: ReturnType<typeof setTimeout> }
  >();

  const watchEncryption = (snapshot: NativeCallSnapshot): void => {
    if (!telemetry || disposed) return;
    const faults = new Map<string, NativeCallEncryptionState>();
    for (const participant of snapshot.remoteParticipants ?? []) {
      if (participant.encryptionState && participant.encryptionState !== 'ok') {
        faults.set(participant.identity, participant.encryptionState);
      }
    }
    if (snapshot.localEncryptionState && snapshot.localEncryptionState !== 'ok') {
      faults.set(identity, snapshot.localEncryptionState);
    }
    for (const [id, fault] of encryptionFaults) {
      if (faults.get(id) === fault.state) continue;
      clearTimeout(fault.timer);
      encryptionFaults.delete(id);
    }
    for (const [id, state] of faults) {
      if (encryptionFaults.has(id)) continue;
      const fault = encryptionFaultOf(state);
      telemetry.event(`call.encryption.${fault}_frame`);
      const timer = setTimeout(() => {
        telemetry.failure(`call.encryption.${fault}`, new Error(state));
      }, ENCRYPTION_GRACE_MS);
      encryptionFaults.set(id, { state, timer });
    }
  };

  const publish = (): void => {
    if (!latest) return;
    state = {
      ...stateOf(latest, identity),
      ...(unreachable.length > 0 ? { unreachableBackends: unreachable } : {}),
    };
    const view: CallTransportState = { ...state, participants: [...state.participants] };
    for (const listener of listeners) {
      try {
        listener(view);
      } catch (error) {
        console.warn('[sable call] state listener failed', error);
      }
    }
  };

  const adopt = (snapshot: NativeCallSnapshot): void => {
    if (snapshot.revision <= revision) return;
    revision = snapshot.revision;
    latest = snapshot;
    watchEncryption(snapshot);
    const previous = subscribed;
    subscribed = snapshot.subscriberBackends ?? [];
    const dropped = missing().filter((id) => previous.includes(id) && !unreachable.includes(id));
    unreachable = [...unreachable.filter((id) => !subscribed.includes(id)), ...dropped];
    if (unreachable.length === 0) retryDelay = RETRY_FIRST_MS;
    publish();
    if (dropped.length > 0) scheduleRetry();
  };

  const missing = (): string[] =>
    backends.map(({ id }) => id).filter((id) => id !== publisherId && !subscribed.includes(id));

  const reconcile = async (): Promise<void> => {
    if (!publisherId || backends.length === 0) return;
    backendsPending = true;
    try {
      adopt(
        await plugin.reconcileNativeCallBackends({
          callId,
          publisherId,
          backends: backends.map(({ id, url, jwt }) => ({ id, url, token: jwt })),
        })
      );
      backendsPending = false;
    } finally {
      scheduleRetry();
    }
  };

  const scheduleRetry = (): void => {
    if (disposed || retryTimer !== undefined || (missing().length === 0 && !backendsPending))
      return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (disposed) return;
      unreachable = missing();
      publish();
      if (unreachable.length === 0 && !backendsPending) {
        retryDelay = RETRY_FIRST_MS;
        return;
      }
      retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
      void reconcile().catch(ignoreError);
    }, retryDelay);
  };

  const encode = (key: CallEncryptionKey): string => uint8ArrayToBase64(key.key);

  const pushKey = async (key: CallEncryptionKey): Promise<void> => {
    adopt(
      await plugin.setNativeCallEncryptionKey({
        callId,
        identity: key.identity,
        keyIndex: key.keyIndex,
        key: encode(key),
      })
    );
  };

  return {
    callId,
    connect: async (options) => {
      const stop = await plugin.listenNativeCallSnapshot(adopt);
      if (disposed) {
        stop();
        return;
      }
      unlisten = stop;
      const publisher = options.backends?.find(({ id }) => id === options.publisherId);
      const audioProcessing = nativeAudioProcessing();
      let applied = JSON.stringify(audioProcessing);
      stopAudioProcessing = followSetting(nativeAudioProcessing, (processing) => {
        const next = JSON.stringify(processing);
        if (next === applied || !connected || disposed) return;
        applied = next;
        void plugin
          .setNativeCallAudioProcessing({ callId, ...processing })
          .then(adopt)
          .catch(ignoreError);
      });
      adopt(
        await plugin.connectNativeCall({
          callId,
          url: publisher?.url ?? options.url,
          token: publisher?.jwt ?? options.token,
          microphoneEnabled: options.microphoneEnabled,
          audioProcessing,
          callerName,
          video: {
            camera: nativeVideoEncoding(
              'camera',
              preferences.callCameraResolution,
              preferences.callCameraBitrate,
              preferences.callCameraCodec,
              preferences.callSimulcast,
              encrypted
            ),
            screen: nativeVideoEncoding(
              'screen',
              preferences.callScreenResolution,
              preferences.callScreenBitrate,
              preferences.callScreenCodec,
              preferences.callSimulcast,
              encrypted,
              preferences.callScreenFramerate
            ),
          },
          encryptionKeys: options.encryptionKeys.map((key) => ({
            identity: key.identity,
            keyIndex: key.keyIndex,
            key: encode(key),
          })),
        })
      );
      connected = true;

      const pending = queuedKeys.splice(0, queuedKeys.length);
      for (const key of pending) await pushKey(key);

      if (deafened) {
        try {
          adopt(await plugin.setNativeCallDeafened({ callId, deafened }));
        } catch (error) {
          ignoreError(error);
        }
      }

      if (publisher) {
        backends = options.backends ?? [];
        publisherId = options.publisherId;
        await reconcile();
      }

      if (options.cameraEnabled) {
        try {
          adopt(await plugin.setNativeCallCameraEnabled({ callId, enabled: true }));
        } catch (error) {
          console.warn('[sable call] could not enable camera', error);
        }
      }
    },
    disconnect: async () => {
      disposed = true;
      clearTimeout(retryTimer);
      stopAudioProcessing?.();
      for (const fault of encryptionFaults.values()) clearTimeout(fault.timer);
      encryptionFaults.clear();
      try {
        adopt(await plugin.disconnectNativeCall({ callId }));
      } finally {
        connected = false;
        unlisten?.();
        unlisten = undefined;
      }
    },
    setMicrophoneEnabled: async (enabled) => {
      adopt(await plugin.setNativeCallMicrophoneEnabled({ callId, enabled }));
    },
    setCameraEnabled: async (enabled) => {
      adopt(await plugin.setNativeCallCameraEnabled({ callId, enabled }));
    },
    setParticipantVolume: async (identity, volume, screen = false) => {
      const request = { callId, identity, volume, screenShare: screen };
      adopt(await plugin.setNativeCallParticipantVolume(request));
    },
    setDeafened: async (next) => {
      deafened = next;
      if (!connected) return;
      adopt(await plugin.setNativeCallDeafened({ callId, deafened }));
    },
    setEncryptionKey: async (key) => {
      if (!connected) {
        queuedKeys.push(key);
        return;
      }
      await pushKey(key);
    },
    reconcileBackends: async (next, nextPublisherId) => {
      backends = next;
      publisherId = nextPublisherId ?? publisherId;
      if (connected && !disposed) await reconcile();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      listener({ ...state, participants: [...state.participants] });
      return () => listeners.delete(listener);
    },
    getState: () => ({ ...state, participants: [...state.participants] }),
    capabilities: {
      camera: {
        switch: async () => {
          adopt(await plugin.switchNativeCallCamera({ callId }));
        },
      },
      localVideo: {
        place: async (rect) => {
          adopt(await plugin.setNativeCallLocalVideoOverlay({ callId, ...rect }));
        },
        clear: async () => {
          adopt(await plugin.clearNativeCallLocalVideoOverlay({ callId }));
        },
      },
      remoteVideo: {
        place: async ({ identity, trackId, ...rect }) => {
          adopt(
            await plugin.setNativeCallRemoteVideoOverlay({
              callId,
              participantIdentity: identity,
              trackId,
              ...rect,
            })
          );
        },
        clear: async (trackId) => {
          adopt(await plugin.clearNativeCallRemoteVideoOverlay({ callId, trackId }));
        },
      },
      audioRoutes: supports?.audioRoutes
        ? {
            list: async () => {
              const response = await plugin.getAudioRoutes({ callId });
              adopt(response.receiver);
              return response.routes;
            },
            select: async (routeId) => {
              adopt(await plugin.setAudioRoute({ callId, routeId }));
            },
          }
        : undefined,
      audioInputs: supports?.audioRoutes
        ? {
            list: async () => {
              const response = await plugin.getAudioRoutes({ callId });
              adopt(response.receiver);
              return response.inputs ?? [];
            },
            select: async (inputId) => {
              adopt(await plugin.setAudioInput({ callId, inputId }));
            },
          }
        : undefined,
      pictureInPicture: supports?.pictureInPicture
        ? {
            setEnabled: async (enabled) => {
              if (enabled === pictureInPicture) return;
              adopt(await plugin.setNativeCallPiPEnabled({ callId, enabled }));
              pictureInPicture = enabled;
            },
          }
        : undefined,
      screenShare: supports?.screenShare
        ? {
            setEnabled: async (enabled, choice) => {
              const audio = supports.screenShareAudio && choice?.kind === 'system';
              adopt(await plugin.setNativeCallScreenShareEnabled({ callId, enabled, audio }));
            },
            deviceAudio: supports.screenShareAudio,
          }
        : undefined,
    },
  };
}
