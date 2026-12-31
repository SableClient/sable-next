// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';

import { afterEach, expect, test, vi } from 'vitest';

const presence = vi.hoisted(() => ({
  entry: null as {
    presence: 'online' | 'unavailable' | 'offline';
    statusMessage: string | null;
  } | null,
}));

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';

vi.mock('#lib/rooms/presence.svelte.js', async () => {
  const actual = await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  );
  return {
    ...actual,
    usePresenceStore: () => ({ get: () => presence.entry, peek: () => presence.entry }),
  };
});

import MemberIdentityRow from './MemberIdentityRow.svelte';

const members = [
  {
    user_id: '@bob:example.org',
    display_name: 'Bob',
    real_name: 'Bob',
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  },
];

function profileFor(userId: string) {
  return {
    user_id: userId,
    display_name: 'Bob',
    real_name: 'Bob',
    real_avatar_url: null,
    avatar_url: null,
    bio: null,
    hero_color: null,
    hero_brightness: null,
    banner_url: null,
    status: null,
    pronouns: [],
    timezone: null,
    name_color_light: null,
    name_color_dark: null,
    animal: null,
    extra: [],
  };
}

afterEach(() => {
  core.profile.mockReset();
  core.profile.mockReturnValue(null);
  presence.entry = null;
});

async function mountRow(props: Record<string, unknown>) {
  const instance = render(MemberIdentityRow, {
    props: { userId: '@bob:example.org', members, ...props },
  });
  await vi.waitFor(() => {
    expect(core.profile).toHaveBeenCalled();
  });
  await Promise.resolve();
  return instance;
}

test('follows profile changes for the shown user', async () => {
  let current = $state.raw({
    ...profileFor('@bob:example.org'),
    status: { text: 'Shipping', emoji: null },
  });
  core.profile.mockImplementation(() => current);
  await mountRow({ showStatus: true });
  expect(await screen.findByText('Shipping')).toBeInTheDocument();

  current = {
    ...profileFor('@bob:example.org'),
    status: { text: 'On holiday', emoji: null },
  };

  expect(await screen.findByText('On holiday')).toBeInTheDocument();
  expect(screen.queryByText('Shipping')).not.toBeInTheDocument();
});
