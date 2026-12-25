// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buffer: vi.fn(),
  encode: vi.fn(),
  forgotten: [] as (() => void)[],
}));

vi.mock('./sound', () => ({
  notificationChimeBuffer: mocks.buffer,
  onCustomChimeForgotten: (listener: () => void) => {
    mocks.forgotten.push(listener);
    return () => {};
  },
}));

vi.mock('./wav', () => ({ encodeWav: mocks.encode }));

import { preferences } from '#lib/settings/preferences.svelte.js';

import { syncDesktopNotificationSound } from './desktop-sound.svelte';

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
  const chime = {};
  const wav = new ArrayBuffer(0);
  mocks.buffer.mockResolvedValue(chime);
  mocks.encode.mockResolvedValue(wav);
  preferences.soundsNotificationVolume = 0.5;

  const stop = syncDesktopNotificationSound();
  await vi.waitFor(() => {
    expect(push).toHaveBeenCalledTimes(1);
  });
  expect(mocks.encode).toHaveBeenCalledWith(chime, 0.5);
  expect(push.mock.calls[0]?.[0]).toBe(wav);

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
