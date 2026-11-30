// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import type { ProfileView } from '#src/generated/protocol';
import { CoreError } from '#src/transport';
import { MemberProfile } from './member-profile.svelte.js';

const onProfileChanged = () => () => {};
const cachedUserProfile = () => null;

test('closing a profile prevents a pending failure from reopening or changing it', async () => {
  const request = Promise.withResolvers<ProfileView>();
  const profile = new MemberProfile({
    cachedUserProfile,
    userProfile: () => request.promise,
    onProfileChanged,
  });
  const opening = profile.show('@old', document.createElement('button'));
  profile.close();
  request.reject(new Error('unavailable'));
  await opening;
  expect(profile.open).toBe(false);
  expect(profile.userId).toBeNull();
  expect(profile.anchor).toBeNull();
  expect(profile.failed).toBe(false);
});

test('a later profile remains selected when an earlier request completes', async () => {
  const old = Promise.withResolvers<ProfileView>();
  const next = { display_name: 'Next' } as ProfileView;
  const profile = new MemberProfile({
    cachedUserProfile,
    userProfile: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(next),
    onProfileChanged,
  });
  const anchor = document.createElement('button');
  const first = profile.show('@old', anchor);
  await profile.show('@next', anchor);
  old.resolve({ display_name: 'Old' } as ProfileView);
  await first;
  expect(profile.userId).toBe('@next');
  expect(profile.profile).toEqual(next);
  expect(profile.failed).toBe(false);
});

test('a failed lookup is retried on a backoff', async () => {
  vi.useFakeTimers();
  try {
    const next = { display_name: 'Next' } as ProfileView;
    const userProfile = vi
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(next);
    const profile = new MemberProfile({ cachedUserProfile, userProfile, onProfileChanged });
    await profile.show('@new', document.createElement('button'));
    expect(profile.failed).toBe(true);

    await vi.runAllTimersAsync();
    expect(profile.profile).toEqual(next);
    expect(profile.failed).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test('a profile change for the open member loads it again', async () => {
  let notify = (_userId: string) => {};
  const next = { display_name: 'Next' } as ProfileView;
  const userProfile = vi
    .fn()
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(next);
  const profile = new MemberProfile({
    cachedUserProfile,
    userProfile,
    onProfileChanged: (listener) => {
      notify = listener;
      return () => {};
    },
  });
  await profile.show('@new', document.createElement('button'));
  expect(profile.failed).toBe(true);

  notify('@other');
  expect(userProfile).toHaveBeenCalledTimes(1);
  notify('@new');
  await vi.waitFor(() => {
    expect(profile.profile).toEqual(next);
  });
  expect(profile.failed).toBe(false);
  profile.close();
});

test('an open card shows the cached profile at once and refreshes one older than two minutes', async () => {
  const cached = { display_name: 'Cached' } as ProfileView;
  const fresh = Promise.withResolvers<ProfileView>();
  const userProfile = vi.fn(() => fresh.promise);
  const profile = new MemberProfile({
    cachedUserProfile: () => cached,
    userProfile,
    onProfileChanged,
  });
  const opening = profile.show('@user', document.createElement('button'));
  expect(profile.profile).toEqual(cached);
  expect(userProfile).toHaveBeenCalledWith('@user', true, { maxAgeMs: 2 * 60_000 });

  const next = { display_name: 'Fresh' } as ProfileView;
  fresh.resolve(next);
  await opening;
  expect(profile.profile).toEqual(next);
});

test('a profile the server will not show is not retried', async () => {
  vi.useFakeTimers();
  try {
    const userProfile = vi.fn(() =>
      Promise.reject(new CoreError({ code: 'not_found' }, 'user_profile'))
    );
    const profile = new MemberProfile({ cachedUserProfile, userProfile, onProfileChanged });
    await profile.show('@hidden', document.createElement('button'));
    await vi.runAllTimersAsync();
    expect(profile.failed).toBe(true);
    expect(userProfile).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
