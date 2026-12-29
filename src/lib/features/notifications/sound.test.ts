// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let playNotificationSound: typeof import('./sound').playNotificationSound;
let start: ReturnType<typeof vi.fn>;
let gains: { gain: { value: number } }[];

class MockAudioContext {
  state: AudioContextState = 'running';
  destination = {} as AudioDestinationNode;
  decodeAudioData = vi.fn<() => Promise<AudioBuffer>>().mockResolvedValue({} as AudioBuffer);
  resume = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  createBufferSource = vi.fn<() => AudioBufferSourceNode>(
    () =>
      ({
        addEventListener: vi.fn(),
        buffer: null,
        connect: vi.fn((node: AudioNode) => node),
        start,
      }) as unknown as AudioBufferSourceNode
  );
  createGain = vi.fn<() => GainNode>(() => {
    const node = { gain: { value: 1 }, connect: vi.fn((next: AudioNode) => next) };
    gains.push(node);
    return node as unknown as GainNode;
  });
}

const nativeAudioContext = globalThis.AudioContext;
const nativeFetch = globalThis.fetch;

beforeEach(async () => {
  vi.resetModules();
  start = vi.fn();
  gains = [];
  globalThis.AudioContext = MockAudioContext as unknown as typeof AudioContext;
  globalThis.fetch = vi.fn<() => Promise<Response>>().mockResolvedValue({
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
  } as Response);
  ({ playNotificationSound } = await import('./sound'));
});

afterEach(() => {
  vi.doUnmock('#lib/platform/os.js');
  vi.doUnmock('#lib/platform/calls.js');
  vi.doUnmock('#lib/platform/native-notifications.js');
  vi.doUnmock('./custom-chime-store');
  globalThis.AudioContext = nativeAudioContext;
  globalThis.fetch = nativeFetch;
});

test('plays the notification sound', async () => {
  await playNotificationSound('notification');

  expect(fetch).toHaveBeenCalledWith('/sound/msg.webm');
  expect(start).toHaveBeenCalledOnce();
});

test('loads the sound again after a failed fetch', async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));

  await expect(playNotificationSound('notification')).rejects.toThrow('offline');
  await playNotificationSound('notification');

  expect(fetch).toHaveBeenCalledTimes(2);
  expect(start).toHaveBeenCalledOnce();
});

test('stays silent while a native iOS call owns the audio session', async () => {
  vi.resetModules();
  vi.doMock('#lib/platform/calls.js', () => ({ nativeCallOwnsAudio: () => true }));
  const created = vi.fn();
  globalThis.AudioContext = class extends MockAudioContext {
    constructor() {
      super();
      created();
    }
  } as unknown as typeof AudioContext;
  const sound = await import('./sound');

  (await sound.playSound('mic_on')).stop();
  await sound.playNotificationSound('notification');

  expect(created).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

test('plays nothing when the message sound is none', async () => {
  const { preferences } = await import('#lib/settings/preferences.svelte.js');
  preferences.notificationChime = 'none';

  await playNotificationSound('notification');

  expect(fetch).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

test('plays the uploaded sound and reloads it after a replacement', async () => {
  const bytes = vi
    .fn<() => Promise<ArrayBuffer | undefined>>()
    .mockResolvedValue(new ArrayBuffer(4));
  vi.doMock('./custom-chime-store', () => ({ loadCustomChime: bytes }));
  vi.resetModules();
  const { preferences } = await import('#lib/settings/preferences.svelte.js');
  const sound = await import('./sound');
  preferences.notificationChime = 'custom';

  await sound.playNotificationSound('notification');
  await sound.playNotificationSound('notification');
  sound.forgetCustomChime();
  await sound.playNotificationSound('notification');

  expect(bytes).toHaveBeenCalledTimes(2);
  expect(fetch).not.toHaveBeenCalled();
});

test('falls back to the default sound when the uploaded one is gone', async () => {
  vi.doMock('./custom-chime-store', () => ({ loadCustomChime: () => Promise.resolve(undefined) }));
  vi.resetModules();
  const { preferences } = await import('#lib/settings/preferences.svelte.js');
  const sound = await import('./sound');
  preferences.notificationChime = 'custom';

  await sound.playNotificationSound('notification');

  expect(fetch).toHaveBeenCalledWith('/sound/msg.webm');
});
