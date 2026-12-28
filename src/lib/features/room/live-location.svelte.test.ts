import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { MeasuredFix, WatchFailure } from '#lib/platform/geolocation.js';

const watch = vi.hoisted(() => ({
  fix: (_fix: unknown) => {},
  fail: (_failure: string) => {},
  open: vi.fn(),
  stop: vi.fn(),
}));

vi.mock('#lib/platform/geolocation.js', () => ({
  watchFixes: (onFix: (fix: MeasuredFix) => void, onFailed: (failure: WatchFailure) => void) => {
    watch.fix = onFix as typeof watch.fix;
    watch.fail = onFailed as typeof watch.fail;
    watch.open();
    return watch.stop;
  },
}));

import { LiveLocationSharing } from './live-location.svelte.js';

const ROOM = '!room:example.org';
const PARIS: MeasuredFix = { latitude: 48.8584, longitude: 2.2945, accuracy: 7.6, timestamp: 1000 };

const live = {
  start: vi.fn(() => Promise.resolve(null)),
  update: vi.fn(() => Promise.resolve(true)),
  stop: vi.fn(() => Promise.resolve(null)),
};
let sharing: LiveLocationSharing;

beforeEach(() => {
  vi.useFakeTimers();
  sharing = new LiveLocationSharing({ rpc: { live_location: live } } as never);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function share(roomId = ROOM): Promise<void> {
  const started = sharing.start(roomId, 900_000);
  watch.fix(PARIS);
  await expect(started).resolves.toBe('started');
}

test('a share starts with a measured position and follows the device', async () => {
  await share();
  watch.fix({ ...PARIS, latitude: 48.86, timestamp: 2000 });

  expect(live.start).toHaveBeenCalledWith({
    room_id: ROOM,
    geo_uri: 'geo:48.8584,2.2945;u=8',
    measured_at: 1000,
    duration_ms: 900_000,
  });
  expect(live.update).toHaveBeenCalledWith({
    room_id: ROOM,
    geo_uri: 'geo:48.86,2.2945;u=8',
    measured_at: 2000,
  });
});

test('the device is measured until its last share is over', async () => {
  await share();
  await share('!other:example.org');
  expect(watch.open).toHaveBeenCalledOnce();

  await sharing.stop(ROOM);
  expect(watch.stop).not.toHaveBeenCalled();

  live.update.mockResolvedValueOnce(false);
  watch.fix(PARIS);
  await vi.waitFor(() => {
    expect(watch.stop).toHaveBeenCalledOnce();
  });
});

test.each([
  [
    'a refusal',
    () => {
      watch.fail('denied');
    },
    'denied',
  ],
  [
    'no position in time',
    () => {
      vi.advanceTimersByTime(30_000);
    },
    'unavailable',
  ],
])('%s shares nothing and stops measuring', async (_name, happen, result) => {
  const started = sharing.start(ROOM, 900_000);
  happen();

  await expect(started).resolves.toBe(result);
  expect(live.start).not.toHaveBeenCalled();
  expect(watch.stop).toHaveBeenCalled();
});
