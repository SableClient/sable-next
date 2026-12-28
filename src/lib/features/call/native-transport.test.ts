// @vitest-environment happy-dom

import type {
  ConnectNativeCallRequest,
  NativeCallSnapshot,
} from '@sableclient/tauri-plugin-livekit-mobile';
import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import { preferences } from '#lib/settings/preferences.svelte.js';

const snapshot = (revision: number, overrides: Partial<NativeCallSnapshot> = {}) => ({
  revision,
  callId: '7',
  connectionState: 'connected' as const,
  microphoneEnabled: true,
  cameraEnabled: false,
  screenShareEnabled: false,
  participantCount: 1,
  remoteParticipants: [],
  ...overrides,
});

const plugin = {
  listenNativeCallSnapshot: vi.fn((_handler: (snapshot: NativeCallSnapshot) => void) =>
    Promise.resolve(() => undefined)
  ),
  connectNativeCall: vi.fn(() => Promise.resolve(snapshot(1))),
  setNativeCallCameraEnabled: vi.fn(() => Promise.resolve(snapshot(2, { cameraEnabled: true }))),
  setNativeCallLocalVideoOverlay: vi.fn(() =>
    Promise.resolve(snapshot(3, { cameraEnabled: true }))
  ),
  clearNativeCallLocalVideoOverlay: vi.fn(() =>
    Promise.resolve(snapshot(4, { cameraEnabled: true }))
  ),
  setNativeCallRemoteVideoOverlay: vi.fn(() => Promise.resolve(snapshot(7))),
  clearNativeCallRemoteVideoOverlay: vi.fn(() => Promise.resolve(snapshot(8))),
  getAudioRoutes: vi.fn(() =>
    Promise.resolve({
      routes: [],
      inputs: [{ id: '12', name: 'Phone microphone', type: 'builtin_mic', current: true }],
      receiver: snapshot(5),
    })
  ),
  setAudioInput: vi.fn(() => Promise.resolve(snapshot(6))),
  setNativeCallParticipantVolume: vi.fn(() => Promise.resolve(snapshot(9))),
  disconnectNativeCall: vi.fn(() => Promise.resolve(snapshot(10))),
  reconcileNativeCallBackends: vi.fn(() => Promise.resolve(snapshot(11))),
  setNativeCallDeafened: vi.fn(() => Promise.resolve(snapshot(12))),
  setNativeCallAudioProcessing: vi.fn(() => Promise.resolve(snapshot(13))),
  setNativeCallScreenShareEnabled: vi.fn(() => Promise.resolve(snapshot(14))),
  setNativeCallPiPEnabled: vi.fn(() => Promise.resolve(snapshot(15))),
};

const platform = vi.hoisted(() => ({
  capabilities: {
    screenShare: true,
    audioRoutes: true,
    screenShareAudio: false,
    systemScreenShare: false,
    pictureInPicture: false,
  } as Record<string, boolean> | null,
}));

vi.mock('#lib/platform/calls.js', () => ({
  loadNativeCalls: () => Promise.resolve(plugin),
  nativeCallCapabilities: () => Promise.resolve(platform.capabilities),
}));
vi.mock('#lib/platform/os.js', () => ({
  isNativeMobile: () => false,
}));

const { createNativeTransport } = await import('./native-transport');

const supportedCapabilities = platform.capabilities;

afterEach(() => {
  vi.useRealTimers();
  platform.capabilities = supportedCapabilities;
  preferences.microphoneVolume = 1;
  preferences.echoCancellation = true;
  preferences.callCameraResolution = 'auto';
  preferences.callCameraCodec = 'auto';
  preferences.callScreenFramerate = '30';
});

test('native screen audio is exposed separately from the microphone', async () => {
  const screenShareAudio = { sid: 'screen-audio', muted: false, subscribed: true };
  const remote = { identity: 'alice', screenShareAudio };
  plugin.connectNativeCall.mockResolvedValueOnce(
    snapshot(1, {
      remoteParticipants: [remote],
    })
  );
  const transport = await createNativeTransport('7', 'self');
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });
  expect(transport?.getState().participants[0].screenShareAudio).toEqual({
    id: 'screen-audio',
    muted: false,
    subscribed: true,
  });
  await transport?.setParticipantVolume?.('alice', 0.6, true);
  expect(plugin.setNativeCallParticipantVolume).toHaveBeenLastCalledWith({
    callId: '7',
    identity: 'alice',
    volume: 0.6,
    screenShare: true,
  });
  await transport?.setParticipantVolume?.('alice', 0.8);
  expect(plugin.setNativeCallParticipantVolume).toHaveBeenLastCalledWith({
    callId: '7',
    identity: 'alice',
    volume: 0.8,
    screenShare: false,
  });
});

test('a system hang-up is told apart from a dropped connection', async () => {
  const transport = await createNativeTransport('7', 'self');
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });
  const emit = plugin.listenNativeCallSnapshot.mock.lastCall?.[0];

  emit?.(snapshot(90, { connectionState: 'idle' }));
  expect(transport?.getState()).toMatchObject({
    connection: 'disconnected',
    disconnectReason: 'CLIENT_INITIATED',
  });

  emit?.(snapshot(91, { connectionState: 'failed' }));
  expect(transport?.getState().connection).toBe('disconnected');
  expect(transport?.getState().disconnectReason).toBeUndefined();
});

test('the native transport reports our own participant with its camera', async () => {
  const transport = await createNativeTransport('7', '@kris:example.org:PHONE');
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });

  expect(transport?.getState().self).toMatchObject({
    identity: '@kris:example.org:PHONE',
    local: true,
    microphone: { muted: false },
  });
  expect(transport?.getState().self?.camera).toBeUndefined();

  await transport?.setCameraEnabled(true);
  expect(transport?.getState().self?.camera).toMatchObject({ muted: false });
});

test('the native transport names the system call on connect', async () => {
  const transport = await createNativeTransport('7', 'self', 'Room A');
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });

  expect(plugin.connectNativeCall).toHaveBeenLastCalledWith(
    expect.objectContaining({ callId: '7', callerName: 'Room A' })
  );
});

test('a hang-up during connect neither leaks the listener nor starts the call', async () => {
  const stop = vi.fn(() => undefined);
  let listening = (_stop: () => undefined) => {};
  plugin.listenNativeCallSnapshot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        listening = resolve;
      })
  );
  plugin.connectNativeCall.mockClear();
  const transport = await createNativeTransport('7', 'self', 'Room A');
  const connecting = transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });

  await transport?.disconnect();
  listening(stop);
  await connecting;

  expect(stop).toHaveBeenCalledOnce();
  expect(plugin.connectNativeCall).not.toHaveBeenCalled();
});

test('the native transport places and clears the local video overlay', async () => {
  const transport = await createNativeTransport('7', '@kris:example.org:PHONE');
  const rect = { x: 1, y: 2, width: 3, height: 4, devicePixelRatio: 2 };

  await transport?.capabilities.localVideo?.place(rect);
  expect(plugin.setNativeCallLocalVideoOverlay).toHaveBeenCalledWith({ callId: '7', ...rect });

  await transport?.capabilities.localVideo?.clear();
  expect(plugin.clearNativeCallLocalVideoOverlay).toHaveBeenCalledWith({ callId: '7' });
});

test('the native transport places the remote video over a tile', async () => {
  const transport = await createNativeTransport('7', '@kris:example.org:PHONE');
  const rect = { x: 1, y: 2, width: 3, height: 4, devicePixelRatio: 2 };

  await transport?.capabilities.remoteVideo?.place({ ...rect, identity: 'bob', trackId: 'TR_1' });
  expect(plugin.setNativeCallRemoteVideoOverlay).toHaveBeenCalledWith({
    callId: '7',
    participantIdentity: 'bob',
    trackId: 'TR_1',
    ...rect,
  });

  await transport?.capabilities.remoteVideo?.clear('TR_1');
  expect(plugin.clearNativeCallRemoteVideoOverlay).toHaveBeenCalledWith({
    callId: '7',
    trackId: 'TR_1',
  });
});

test('the native transport lists and selects microphones', async () => {
  const transport = await createNativeTransport('7', '@kris:example.org:PHONE');

  expect(await transport?.capabilities.audioInputs?.list()).toEqual([
    { id: '12', name: 'Phone microphone', type: 'builtin_mic', current: true },
  ]);
  await transport?.capabilities.audioInputs?.select('12');
  expect(plugin.setAudioInput).toHaveBeenCalledWith({ callId: '7', inputId: '12' });
});

test('a multi-server call publishes on its own backend and subscribes to the others', async () => {
  vi.useFakeTimers();
  const backends = [
    { id: 'own', url: 'wss://own.example.org', jwt: 'own-jwt', identity: 'self' },
    { id: 'other', url: 'wss://other.example.org', jwt: 'other-jwt', identity: 'self' },
  ];
  plugin.connectNativeCall.mockClear();
  plugin.reconcileNativeCallBackends.mockClear();
  plugin.reconcileNativeCallBackends.mockResolvedValueOnce(snapshot(20));
  const transport = await createNativeTransport('7', 'self');
  await transport?.connect({
    url: 'wss://ignored.example.org',
    token: 'ignored',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
    publisherId: 'own',
    backends,
  });

  expect(plugin.connectNativeCall).toHaveBeenCalledWith(
    expect.objectContaining({ url: 'wss://own.example.org', token: 'own-jwt' })
  );
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledWith({
    callId: '7',
    publisherId: 'own',
    backends: [
      { id: 'own', url: 'wss://own.example.org', token: 'own-jwt' },
      { id: 'other', url: 'wss://other.example.org', token: 'other-jwt' },
    ],
  });
  expect(transport?.getState().unreachableBackends).toBeUndefined();

  plugin.reconcileNativeCallBackends.mockResolvedValueOnce(
    snapshot(21, { subscriberBackends: ['other'] })
  );
  await vi.advanceTimersByTimeAsync(2_000);
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledTimes(2);
  expect(transport?.getState().unreachableBackends).toBeUndefined();

  await transport?.disconnect();
});

test('a backend that stays disconnected is reported unreachable and retried', async () => {
  vi.useFakeTimers();
  plugin.reconcileNativeCallBackends.mockClear();
  plugin.reconcileNativeCallBackends.mockImplementation(() => Promise.resolve(snapshot(30)));
  const transport = await createNativeTransport('7', 'self');
  await transport?.connect({
    url: 'wss://own.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
    publisherId: 'own',
    backends: [
      { id: 'own', url: 'wss://own.example.org', jwt: 'own-jwt', identity: 'self' },
      { id: 'other', url: 'wss://other.example.org', jwt: 'other-jwt', identity: 'self' },
    ],
  });

  await vi.advanceTimersByTimeAsync(2_000);
  expect(transport?.getState().unreachableBackends).toEqual(['other']);
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledTimes(2);

  await transport?.disconnect();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledTimes(2);
});

test('a subscriber backend that drops mid-call is reported unreachable and retried', async () => {
  vi.useFakeTimers();
  let emit: (snapshot: NativeCallSnapshot) => void = () => {};
  plugin.listenNativeCallSnapshot.mockImplementationOnce((handler) => {
    emit = handler;
    return Promise.resolve(() => undefined);
  });
  plugin.reconcileNativeCallBackends.mockClear();
  plugin.reconcileNativeCallBackends.mockImplementation(() =>
    Promise.resolve(snapshot(40, { subscriberBackends: ['other'] }))
  );
  const transport = await createNativeTransport('7', 'self');
  await transport?.connect({
    url: 'wss://own.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
    publisherId: 'own',
    backends: [
      { id: 'own', url: 'wss://own.example.org', jwt: 'own-jwt', identity: 'self' },
      { id: 'other', url: 'wss://other.example.org', jwt: 'other-jwt', identity: 'self' },
    ],
  });
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledTimes(1);

  emit(snapshot(41, { subscriberBackends: [] }));
  expect(transport?.getState().unreachableBackends).toEqual(['other']);

  plugin.reconcileNativeCallBackends.mockImplementation(() =>
    Promise.resolve(snapshot(42, { subscriberBackends: ['other'] }))
  );
  await vi.advanceTimersByTimeAsync(2_000);
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledTimes(2);
  expect(transport?.getState().unreachableBackends).toBeUndefined();

  emit(snapshot(43, { subscriberBackends: [] }));
  plugin.reconcileNativeCallBackends.mockImplementation(() =>
    Promise.resolve(snapshot(44, { subscriberBackends: ['other'] }))
  );
  await vi.advanceTimersByTimeAsync(2_000);
  expect(plugin.reconcileNativeCallBackends).toHaveBeenCalledTimes(3);

  await transport?.disconnect();
});

test('an encryption fault that outlasts the grace period is reported once', async () => {
  vi.useFakeTimers();
  let emit: (snapshot: NativeCallSnapshot) => void = () => {};
  plugin.listenNativeCallSnapshot.mockImplementationOnce((handler) => {
    emit = handler;
    return Promise.resolve(() => undefined);
  });
  const telemetry = { event: vi.fn(), failure: vi.fn() };
  const transport = await createNativeTransport('7', 'self', undefined, telemetry);
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });

  emit(
    snapshot(50, {
      remoteParticipants: [{ identity: 'alice', encryptionState: 'missing_key' }],
      localEncryptionState: 'encryption_failed',
    })
  );
  expect(telemetry.event).toHaveBeenCalledWith('call.encryption.missing_key_frame');
  expect(telemetry.event).toHaveBeenCalledWith('call.encryption.error_frame');

  emit(snapshot(51, { remoteParticipants: [{ identity: 'alice', encryptionState: 'ok' }] }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(telemetry.failure).not.toHaveBeenCalled();

  emit(
    snapshot(52, {
      remoteParticipants: [{ identity: 'alice', encryptionState: 'decryption_failed' }],
    })
  );
  emit(
    snapshot(53, {
      remoteParticipants: [{ identity: 'alice', encryptionState: 'decryption_failed' }],
    })
  );
  await vi.advanceTimersByTimeAsync(10_000);
  expect(telemetry.failure).toHaveBeenCalledOnce();
  expect(telemetry.failure).toHaveBeenCalledWith('call.encryption.invalid_key', expect.any(Error));

  await transport?.disconnect();
});

test('the native transport reports who is speaking', async () => {
  plugin.connectNativeCall.mockResolvedValueOnce(
    snapshot(1, {
      localSpeaking: true,
      remoteParticipants: [{ identity: 'alice', speaking: true }, { identity: 'bob' }],
    })
  );
  const transport = await createNativeTransport('7', 'self');
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });

  expect(transport?.getState().self?.speaking).toBe(true);
  expect(transport?.getState().participants.map(({ speaking }) => speaking)).toEqual([true, false]);
});

test('deafening stops receiving audio natively, also when asked before connecting', async () => {
  const transport = await createNativeTransport('7', 'self');
  await transport?.setDeafened?.(true);
  expect(plugin.setNativeCallDeafened).not.toHaveBeenCalled();

  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });
  expect(plugin.setNativeCallDeafened).toHaveBeenLastCalledWith({ callId: '7', deafened: true });

  await transport?.setDeafened?.(false);
  expect(plugin.setNativeCallDeafened).toHaveBeenLastCalledWith({ callId: '7', deafened: false });
});

test('microphone processing and gain follow the settings during a native call', async () => {
  preferences.microphoneVolume = 1.5;
  flushSync();
  const calls = () =>
    plugin.setNativeCallAudioProcessing.mock.calls
      .map(([request]: unknown[]) => request as { callId: string })
      .filter(({ callId }) => callId === 'processing');
  const transport = await createNativeTransport('processing', 'self');
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });
  expect(plugin.connectNativeCall).toHaveBeenLastCalledWith(
    expect.objectContaining({
      audioProcessing: {
        echoCancellation: preferences.echoCancellation,
        noiseSuppression: preferences.noiseSuppression,
        autoGainControl: preferences.autoGainControl,
        microphoneGain: 1.5,
      },
    })
  );
  flushSync();
  expect(calls()).toEqual([]);

  preferences.echoCancellation = !preferences.echoCancellation;
  flushSync();
  expect(calls()).toEqual([
    {
      callId: 'processing',
      echoCancellation: preferences.echoCancellation,
      noiseSuppression: preferences.noiseSuppression,
      autoGainControl: preferences.autoGainControl,
      microphoneGain: 1.5,
    },
  ]);

  preferences.microphoneVolume = 0.5;
  flushSync();
  expect(calls().at(-1)).toMatchObject({ microphoneGain: 0.5 });

  await transport?.disconnect();
  preferences.echoCancellation = !preferences.echoCancellation;
  flushSync();
  expect(calls()).toHaveLength(2);
});

test('a native call is connected with the video quality settings', async () => {
  preferences.callCameraResolution = '720';
  preferences.callCameraCodec = 'av1';
  preferences.callScreenFramerate = '30';
  const transport = await createNativeTransport('7', 'self', undefined, undefined, true);
  await transport?.connect({
    url: 'wss://sfu.example.org',
    token: 'jwt',
    microphoneEnabled: true,
    cameraEnabled: false,
    encryptionKeys: [],
  });

  const [request] = plugin.connectNativeCall.mock.lastCall as unknown as [ConnectNativeCallRequest];
  expect(request.video?.camera).toMatchObject({ width: 1280, height: 720, codec: 'h264' });
  expect(request.video?.screen).toMatchObject({ frameRate: 30, maxBitrate: 5_000_000 });
});

test('the native transport offers only what the platform supports', async () => {
  const supported = platform.capabilities;
  platform.capabilities = { ...supported, screenShare: false, audioRoutes: false };
  const limited = await createNativeTransport('7', 'self');
  expect(limited?.capabilities.screenShare).toBeUndefined();
  expect(limited?.capabilities.audioRoutes).toBeUndefined();

  platform.capabilities = null;
  const unknown = await createNativeTransport('7', 'self');
  expect(unknown?.capabilities.screenShare).toBeUndefined();

  platform.capabilities = supported;
  const full = await createNativeTransport('7', 'self');
  expect(full?.capabilities.screenShare).toBeDefined();
  expect(full?.capabilities.audioRoutes).toBeDefined();
});

test('screen sharing sends the device sound only when asked and supported', async () => {
  const supported = platform.capabilities;
  platform.capabilities = { ...supported, screenShareAudio: true };
  const transport = await createNativeTransport('7', 'self');
  expect(transport?.capabilities.screenShare?.deviceAudio).toBe(true);

  await transport?.capabilities.screenShare?.setEnabled(true, { kind: 'system', exclude: [] });
  expect(plugin.setNativeCallScreenShareEnabled).toHaveBeenLastCalledWith({
    callId: '7',
    enabled: true,
    audio: true,
  });
  await transport?.capabilities.screenShare?.setEnabled(true, { kind: 'none' });
  expect(plugin.setNativeCallScreenShareEnabled).toHaveBeenLastCalledWith({
    callId: '7',
    enabled: true,
    audio: false,
  });

  platform.capabilities = supported;
  const silent = await createNativeTransport('7', 'self');
  expect(silent?.capabilities.screenShare?.deviceAudio).toBe(false);
  await silent?.capabilities.screenShare?.setEnabled(true, { kind: 'system', exclude: [] });
  expect(plugin.setNativeCallScreenShareEnabled).toHaveBeenLastCalledWith({
    callId: '7',
    enabled: true,
    audio: false,
  });
});

test('picture-in-picture is armed once per change where the platform has it', async () => {
  const supported = platform.capabilities;
  platform.capabilities = { ...supported, pictureInPicture: true };
  const transport = await createNativeTransport('7', 'self');
  platform.capabilities = supported;

  await transport?.capabilities.pictureInPicture?.setEnabled(true);
  await transport?.capabilities.pictureInPicture?.setEnabled(true);
  await transport?.capabilities.pictureInPicture?.setEnabled(false);
  expect(plugin.setNativeCallPiPEnabled.mock.calls).toEqual([
    [{ callId: '7', enabled: true }],
    [{ callId: '7', enabled: false }],
  ]);

  const without = await createNativeTransport('7', 'self');
  expect(without?.capabilities.pictureInPicture).toBeUndefined();
});
