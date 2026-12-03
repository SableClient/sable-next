import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { ProfileView } from '#src/generated/protocol';
import { CoreError } from '#src/transport';

import { TimelineItemProfiles } from './timeline-item-profiles.svelte.js';

const profile = (display_name: string) => ({ display_name }) as ProfileView;

function setup(cached: ProfileView | null = null, stale = false) {
  let notify: (userId: string) => void = () => {};
  const userProfile = vi.fn<(userId: string) => Promise<ProfileView>>();
  const forgetProfileFailure = vi.fn<(userId: string) => void>();
  const core = {
    userProfile,
    cachedUserProfile: (_userId: string, allowStale = false) =>
      stale && !allowStale ? null : cached,
    forgetProfileFailure,
    onProfileChanged: (listener: (userId: string) => void) => {
      notify = listener;
      return () => {};
    },
  } as unknown as CoreClient;
  return {
    profiles: new TimelineItemProfiles(core),
    userProfile,
    forgetProfileFailure,
    notify: (id: string) => {
      notify(id);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test('a failed lookup is retried past the remembered failure', async () => {
  const { profiles, userProfile, forgetProfileFailure } = setup();
  userProfile.mockRejectedValueOnce(new Error('limited')).mockResolvedValueOnce(profile('a'));
  profiles.sync('@a:x', null, false);
  await vi.advanceTimersByTimeAsync(300);
  expect(profiles.sender).toBeNull();
  expect(forgetProfileFailure).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(forgetProfileFailure).toHaveBeenCalledWith('@a:x');
  expect(profiles.sender).toEqual(profile('a'));
  profiles.dispose();
});

test('a profile the server will not show is not retried', async () => {
  const { profiles, userProfile, forgetProfileFailure } = setup();
  userProfile.mockRejectedValue(new CoreError({ code: 'not_found' }, 'user_profile'));
  profiles.sync('@a:x', null, false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(userProfile).toHaveBeenCalledOnce();
  expect(forgetProfileFailure).not.toHaveBeenCalled();
  profiles.dispose();
});

test('a profile change refetches while keeping the old profile on screen', async () => {
  const { profiles, userProfile, notify } = setup();
  userProfile.mockResolvedValueOnce(profile('old')).mockResolvedValueOnce(profile('new'));
  profiles.sync('@a:x', null, false);
  await vi.advanceTimersByTimeAsync(300);
  expect(profiles.sender).toEqual(profile('old'));
  notify('@a:x');
  expect(profiles.sender).toEqual(profile('old'));
  await vi.advanceTimersByTimeAsync(300);
  expect(profiles.sender).toEqual(profile('new'));
  profiles.dispose();
});

test('a change for another user is ignored', async () => {
  const { profiles, userProfile, notify } = setup();
  userProfile.mockResolvedValue(profile('a'));
  profiles.sync('@a:x', null, false);
  await vi.advanceTimersByTimeAsync(300);
  notify('@b:x');
  await vi.advanceTimersByTimeAsync(300);
  expect(userProfile).toHaveBeenCalledTimes(1);
  profiles.dispose();
});

test('a cached profile is shown at once without a lookup', () => {
  const { profiles, userProfile } = setup(profile('cached'));
  profiles.sync('@a:x', null, false);
  expect(profiles.sender).toEqual(profile('cached'));
  expect(userProfile).not.toHaveBeenCalled();
  profiles.dispose();
});

test('new rows keep expired sender and reply colors and pronouns while refreshing', async () => {
  const cached = {
    ...profile('cached'),
    name_color_light: '#224466',
    name_color_dark: '#88aacc',
    pronouns: [{ summary: 'they/them', language: null }],
  } as ProfileView;
  const { profiles, userProfile } = setup(cached, true);
  const refresh = Promise.withResolvers<ProfileView>();
  userProfile.mockReturnValue(refresh.promise);

  profiles.sync('@a:x', '@b:x', false);
  expect(profiles.sender).toEqual(cached);
  expect(profiles.reply).toEqual(cached);
  await vi.advanceTimersByTimeAsync(300);
  expect(userProfile).toHaveBeenCalledTimes(2);
  expect(profiles.sender).toEqual(cached);
  expect(profiles.reply).toEqual(cached);

  const updated = { ...cached, name_color_dark: '#aaccff', pronouns: [] };
  refresh.resolve(updated);
  await vi.advanceTimersByTimeAsync(0);
  expect(profiles.sender).toEqual(updated);
  expect(profiles.reply).toEqual(updated);
  profiles.dispose();
});

test('a failed refresh keeps the last known profile visible', async () => {
  const cached = profile('cached');
  const { profiles, userProfile } = setup(cached, true);
  userProfile.mockRejectedValue(new Error('offline'));
  profiles.sync('@a:x', null, false);

  await vi.advanceTimersByTimeAsync(300);
  expect(profiles.sender).toEqual(cached);
  await vi.advanceTimersByTimeAsync(3000);
  expect(userProfile).toHaveBeenCalledTimes(2);
  expect(profiles.sender).toEqual(cached);
  profiles.dispose();
});

test('a row torn down before the lookup delay never asks', async () => {
  const { profiles, userProfile } = setup();
  profiles.sync('@a:x', null, false);
  profiles.dispose();
  await vi.advanceTimersByTimeAsync(1000);
  expect(userProfile).not.toHaveBeenCalled();
});
