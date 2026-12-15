// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import type { ProfileView } from '#src/generated/protocol';
import { MemberProfile } from './member-profile.svelte.js';

const profile = () => null;

test('closing a profile prevents a pending failure from reopening or changing it', async () => {
  const request = Promise.withResolvers<ProfileView>();
  const card = new MemberProfile({ profile, shownProfile: () => request.promise });
  const opening = card.show('@old', document.createElement('button'));
  card.close();
  request.reject(new Error('unavailable'));
  await opening;
  expect(card.open).toBe(false);
  expect(card.userId).toBeNull();
  expect(card.anchor).toBeNull();
  expect(card.failed).toBe(false);
});

test('a later profile remains selected when an earlier request completes', async () => {
  const old = Promise.withResolvers<ProfileView>();
  const card = new MemberProfile({
    profile,
    shownProfile: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce({}),
  });
  const anchor = document.createElement('button');
  const first = card.show('@old', anchor);
  await card.show('@next', anchor);
  old.reject(new Error('unavailable'));
  await first;
  expect(card.userId).toBe('@next');
  expect(card.failed).toBe(false);
});

test('a failed lookup shows as failed until the profile arrives', async () => {
  let shown: ProfileView | null = null;
  const card = new MemberProfile({
    profile: () => shown,
    shownProfile: vi.fn().mockRejectedValue(new Error('unavailable')),
  });
  await card.show('@new', document.createElement('button'));
  expect(card.failed).toBe(true);

  shown = { display_name: 'Next' } as ProfileView;
  expect(card.profile).toEqual(shown);
  expect(card.failed).toBe(false);
});

test('an open card shows the reactive profile and refreshes it', async () => {
  const cached = { display_name: 'Cached' } as ProfileView;
  const shownProfile = vi.fn().mockResolvedValue(cached);
  const card = new MemberProfile({ profile: () => cached, shownProfile });
  const opening = card.show('@user', document.createElement('button'));
  expect(card.profile).toEqual(cached);
  expect(shownProfile).toHaveBeenCalledWith('@user', true);
  await opening;
});
