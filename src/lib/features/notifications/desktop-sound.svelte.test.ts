// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buffer: vi.fn(),
  forgotten: [] as (() => void)[],
}));

vi.mock('./sound', () => ({
  notificationChimeBuffer: mocks.buffer,
  onCustomChimeForgotten: (listener: () => void) => {
    mocks.forgotten.push(listener);
    return () => {};
  },
}));

import { preferences } from '#lib/settings/preferences.svelte.js';

import { syncDesktopNotificationSound } from './desktop-sound.svelte';

const pcm = {
  sampleRate: 8000,
  numberOfChannels: 1,
  length: 2,
  getChannelData: () => new Float32Array([0.5, -0.5]),
};

afterEach(() => {
  vi.unstubAllGlobals();
  mocks.forgotten.length = 0;
  preferences.soundsNotificationVolume = 1;
});

function bridge(platform: string) {
  const setNotificationSound = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('sableElectron', { platform, setNotificationSound });
  return setNotificationSound;
}

test('pushes the chime with the volume baked in, and again when the custom chime changes', async () => {
  const push = bridge('linux');
  mocks.buffer.mockResolvedValue(pcm);
  preferences.soundsNotificationVolume = 0.5;

  const stop = syncDesktopNotificationSound();
  await vi.waitFor(() => {
    expect(push).toHaveBeenCalledTimes(1);
  });
  const wav = new DataView(push.mock.calls[0]?.[0] as ArrayBuffer);
  expect(wav.getInt16(44, true)).toBe(0x1fff);

  mocks.forgotten[0]?.();
  await vi.waitFor(() => {
    expect(push).toHaveBeenCalledTimes(2);
  });
  stop?.();
});

test('pushes silence when the chime is off or muted', async () => {
  const push = bridge('linux');
  mocks.buffer.mockResolvedValue(null);

  const stop = syncDesktopNotificationSound();
  await vi.waitFor(() => {
    expect(push).toHaveBeenCalledWith(null);
  });
  stop?.();
});

test('leaves other platforms alone', () => {
  const push = bridge('darwin');

  expect(syncDesktopNotificationSound()).toBeUndefined();
  expect(push).not.toHaveBeenCalled();
});
