// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type {
  MemberView,
  MutualRoomView,
  ProfileView,
  RoomPermissionsView,
} from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

import { core as baseCore } from '#lib/core/__mocks__/context.js';
import { CoreError, transportFailure } from '#src/transport';

const core = Object.assign(baseCore, {
  session: { user_id: '@me:example.org' },
  userRelations: vi.fn<() => Promise<{ mutual_rooms: MutualRoomView[]; ignored: boolean }>>(),
  setUserIgnored: vi.fn<() => Promise<void>>(),
});
Object.assign(core.rpc.rooms, { createDm: vi.fn<() => Promise<string>>() });
Object.assign(core.rpc.messages, { send: vi.fn<(params: unknown) => Promise<void>>() });
Object.assign(core.rpc.members, {
  kick: vi.fn<(params: object) => Promise<null>>(),
  ban: vi.fn<(params: object) => Promise<null>>(),
  setUserPowerLevel: vi.fn<(params: object) => Promise<null>>(),
  list: vi.fn<(params: object) => Promise<MemberView[]>>(() => Promise.resolve([])),
});

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
const afterOverlayPops = vi.hoisted(() => vi.fn(() => Promise.resolve()));
afterEach(() => {
  afterOverlayPops.mockImplementation(() => Promise.resolve());
  core.profile.mockReturnValue(null);
});
vi.mock('#lib/platform/overlay-back.svelte.js', async (original) => ({
  ...(await original<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  afterOverlayPops,
}));

import { goto } from '#lib/test-support/app-navigation.js';

const toastError = vi.hoisted(() => vi.fn());
const toastInfo = vi.hoisted(() => vi.fn());
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: { error: toastError, info: toastInfo } }));

const roomList = vi.hoisted(() => ({ rooms: [] as unknown[] }));
vi.mock('#lib/rooms/room-list.svelte.js', async () => ({
  hasDirectRoom: (
    await vi.importActual<typeof import('#lib/rooms/room-list.svelte.js')>(
      '#lib/rooms/room-list.svelte.js'
    )
  ).hasDirectRoom,
  useRoomList: () => ({
    get rooms() {
      return roomList.rooms;
    },
    byId: (roomId: string) =>
      roomId === '!dm:example.org' ? { room_id: roomId, is_direct: true } : undefined,
  }),
  roomPathParamFromId: (roomId: string) => roomId,
}));

vi.mock('#lib/rooms/presence.svelte.js', async () => {
  const actual = await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  );
  return { ...actual, usePresenceStore: () => ({ get: () => null, peek: () => null }) };
});

import { preferences } from '#lib/settings/preferences.svelte.js';

import MentionProfileCard from './MentionProfileCard.svelte';
import MemberIdentityRow from './MemberIdentityRow.svelte';
import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.ts';

const emptyProfile: ProfileView = {
  user_id: '@alice:example.org',
  display_name: null,
  real_name: null,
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
  supporter_awards: null,
  legacy_fields: [],
};

core.userRelations.mockResolvedValue({ mutual_rooms: [], ignored: false });

const user = userEvent.setup();

test('shows pronouns on the profile card but not in the member list', async () => {
  const profile = {
    ...emptyProfile,
    display_name: 'Alice',
    pronouns: [{ summary: 'they/them', language: null }],
  };
  core.profile.mockReturnValue(profile);
  render(MemberIdentityRow, { userId: profile.user_id, members: [] });
  render(MentionProfileCard, {
    userId: profile.user_id,
    roomId: '!room:example.org',
    member: null,
    profile,
  });
  await vi.waitFor(() => {
    expect(document.querySelector('.member-identity-row')).toHaveTextContent('Alice');
  });
  expect(document.querySelector('.sender-identity-pronoun')).toBeNull();
  expect(document.querySelector('.profile-pronoun-pill')).toHaveTextContent('they/them');

  try {
    preferences.showPronouns = false;
    await tick();
    expect(document.querySelector('.profile-pronoun-pill')).toHaveTextContent('they/them');
  } finally {
    preferences.showPronouns = true;
  }
});

test('lists every pronoun on the profile card past the pill limit', async () => {
  const profile = {
    ...emptyProfile,
    display_name: 'Alice',
    pronouns: [
      { summary: 'she/her', language: null },
      { summary: 'they/them', language: null },
    ],
  };
  try {
    preferences.pronounPillLimit = '1';
    render(MentionProfileCard, {
      userId: profile.user_id,
      roomId: '!room:example.org',
      member: null,
      profile,
    });
    await tick();
    const pills = document.querySelectorAll('.profile-pronoun-pill .pronoun-pill-row > *');
    expect(Array.from(pills, (pill) => pill.textContent.trim())).toEqual(['she/her', 'they/them']);
  } finally {
    preferences.pronounPillLimit = '3';
  }
});

async function press(element: Element | null | undefined): Promise<void> {
  if (!element) throw new Error('nothing to press');
  await user.click(element);
}

async function chooseAction(name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(name) }));
}

async function openModerate(): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: /Moderate/ }));
}

async function chooseModeration(name: string): Promise<void> {
  await openModerate();
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(name) }));
}

test('keeps the clicked room member identity when the global profile loads', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: {
        user_id: '@alice:example.org',
        display_name: 'Room Alice',
        real_name: 'Room Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: {
        ...emptyProfile,
        display_name: 'Global Alice',
        bio: '<strong>Global bio</strong>',
      },
    },
  });
  await tick();

  expect(document.querySelector('.profile-card-name')?.textContent).toBe('Room Alice');
  expect(document.querySelector('.profile-card-bio strong')?.textContent).toBe('Global bio');
});

test.each(['New Alice', null])(
  'keeps room identity when a stale profile loads (%s)',
  async (display_name) => {
    const member: MemberView = {
      user_id: emptyProfile.user_id,
      display_name,
      avatar_url: null,
      real_name: display_name,
      real_avatar_url: null,
      power_level: 0,
      membership: 'join',
      member_ts: null,
      kicked: false,
      service: false,
    };
    let loaded = $state.raw<ProfileView | null>(null);
    core.profile.mockImplementation(() => loaded);
    render(MemberIdentityRow, { userId: member.user_id, members: [member] });
    const props = { userId: member.user_id, roomId: '!room:example.org', member, profile: null };
    const card = render(MentionProfileCard, props);
    await tick();

    const name = display_name ?? member.user_id;
    expect(document.querySelector('.profile-card-name')).toHaveTextContent(name);
    expect(document.querySelector('.member-name')).toHaveTextContent(name);
    expect(document.querySelector('.avatar-root .media-image')).toBeNull();

    const stale = {
      ...emptyProfile,
      display_name: 'Old Alice',
      avatar_url: 'mxc://example.org/old-avatar',
      bio: '<strong>Global bio</strong>',
      pronouns: [{ summary: 'they/them', language: null }],
    };
    loaded = stale;
    await card.rerender({ ...props, profile: stale });
    await vi.waitFor(() => {
      expect(document.querySelector('.member-identity-row')).toHaveTextContent(name);
    });

    expect(document.querySelector('.profile-card-name')).toHaveTextContent(name);
    expect(document.querySelector('.member-name')).toHaveTextContent(name);
    expect(document.querySelector('.avatar-root .media-image')).toBeNull();
    expect(document.querySelector('.profile-card-bio strong')).toHaveTextContent('Global bio');
  }
);

test('uses the room role name, emoji and colour when the profile has no name colour', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: {
        user_id: '@alice:example.org',
        display_name: 'Room Alice',
        real_name: 'Room Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 50,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
      powerTags: { 50: { name: 'Sentinel', color: '#ff0000', icon: '🛡️' } },
    },
  });
  await tick();

  expect(document.querySelector('.profile-card-meta')?.textContent).toContain('🛡️');
  expect(document.querySelector('.profile-card-meta')?.textContent).toContain('Sentinel');
  expect(document.querySelector('.profile-card')?.getAttribute('style')).toContain('#cf0000');
});

test('leaves out the bio and metadata panels when the profile has neither', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });
  await tick();

  expect(document.querySelector('.profile-card-bio')).toBeNull();
  expect(document.querySelector('.profile-card-meta')).toBeNull();
  expect(document.querySelector('.profile-card-footer')).toBeNull();
});

test('opens a profile avatar through viewer callback', async () => {
  const openStandaloneSpy = vi.spyOn(mediaViewerState, 'openStandalone');
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: { ...emptyProfile, display_name: 'Alice', avatar_url: 'mxc://example.org/avatar' },
    },
  });
  await tick();

  const avatarButton = screen.getByRole('button', { name: 'View avatar of Alice' });
  expect(avatarButton.querySelector('.avatar-root')).toHaveAttribute('aria-hidden', 'true');
  await user.click(avatarButton);

  expect(openStandaloneSpy).toHaveBeenCalledWith('mxc://example.org/avatar', 'Alice');
});

test('loads a member card avatar from the original media', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([0x47, 0x49, 0x46, 0x38]));
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: { ...emptyProfile, display_name: 'Alice', avatar_url: 'mxc://example.org/animated' },
    },
  });

  await vi.waitFor(() => {
    expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/animated', 0, 0);
  });
});

test('sends a direct message from the sheet composer', async () => {
  core.rpc.rooms.createDm.mockResolvedValue('!dm:example.org');
  core.rpc.messages.send.mockResolvedValue(null);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
      variant: 'sheet',
    },
  });
  await tick();

  await user.type(screen.getByRole('textbox'), 'hi there{Enter}');
  await vi.waitFor(() => {
    expect(core.rpc.messages.send).toHaveBeenCalledWith(
      expect.objectContaining({ room_id: '!dm:example.org', body: 'hi there' })
    );
  });

  expect(core.rpc.rooms.createDm).toHaveBeenCalledWith({
    user_id: '@alice:example.org',
    encrypted: null,
    encrypt_new: true,
  });
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/direct/'));
  });
});

test('opens the existing chat without sending from the Open DM button', async () => {
  core.rpc.rooms.createDm.mockResolvedValue('!dm:example.org');
  roomList.rooms = [
    {
      room_id: '!dm:example.org',
      is_direct: true,
      is_tombstoned: false,
      direct_targets: ['@alice:example.org'],
    },
  ];
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });
  await tick();

  await user.click(screen.getByRole('button', { name: 'Open DM' }));
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/direct/'));
  });

  expect(core.rpc.rooms.createDm).toHaveBeenCalledWith({
    user_id: '@alice:example.org',
    encrypted: null,
    encrypt_new: true,
  });
  expect(core.rpc.messages.send).not.toHaveBeenCalled();
  roomList.rooms = [];
});

test('asks before the Start DM button creates a new chat', async () => {
  core.rpc.rooms.createDm.mockClear();
  core.rpc.rooms.createDm.mockResolvedValue('!dm:example.org');
  vi.mocked(goto).mockClear();
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });
  await tick();

  await user.click(screen.getByRole('button', { name: 'Start DM' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await vi.waitFor(() => {
    expect(document.body.style.pointerEvents).toBe('');
  });
  expect(core.rpc.rooms.createDm).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Start DM' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start chat' })
  );
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/direct/'));
  });
  expect(core.rpc.rooms.createDm).toHaveBeenCalledWith({
    user_id: '@alice:example.org',
    encrypted: null,
    encrypt_new: true,
  });
});

test('starting a chat waits for the closed dialog to leave history before navigating', async () => {
  core.rpc.rooms.createDm.mockClear();
  core.rpc.rooms.createDm.mockResolvedValue('!dm:example.org');
  vi.mocked(goto).mockClear();
  let release!: () => void;
  const popped = new Promise<void>((resolve) => {
    release = resolve;
  });
  afterOverlayPops.mockImplementation(() => popped);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });
  await tick();

  await user.click(screen.getByRole('button', { name: 'Start DM' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start chat' })
  );
  await vi.waitFor(() => {
    expect(core.rpc.rooms.createDm).toHaveBeenCalled();
  });
  await tick();
  expect(vi.mocked(goto).mock.calls.some(([url]) => url.includes('/direct/'))).toBe(false);

  release();
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/direct/'));
  });
});

function extraKeys(): string[] {
  return [...document.querySelectorAll('.profile-keys button')].map((key) =>
    key.textContent.trim()
  );
}

async function openExtra(key: string): Promise<void> {
  const button = [...document.querySelectorAll<HTMLButtonElement>('.profile-keys button')].find(
    (candidate) => candidate.textContent.trim() === key
  );
  await press(button);
}

test('renders the extended profile fields', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: {
        ...emptyProfile,
        status: { text: 'beyond the shore', emoji: '🌙' },
        pronouns: [
          { summary: 'she/her', language: 'en' },
          { summary: 'iel', language: 'fr' },
        ],
        timezone: 'Europe/Paris',
        animal: { is_animal: 'cat', has_animal: null, animal_need: 'headpats' },
        extra: [{ key: 'net.example.mood', value: 'sleepy' }],
      },
    },
  });
  await tick();

  const meta = document.querySelectorAll('.profile-card-meta .profile-meta-item');
  expect(document.querySelector('.profile-pronoun-pill')?.textContent.trim()).toBe('she/her');
  expect(meta[0].textContent).toContain('(Europe/Paris)');
  expect(meta[1].textContent).toBe('Is cat, give headpats!');
  expect(document.querySelector('.profile-card-status')?.textContent.trim()).toBe(
    '🌙beyond the shore'
  );
  const toggle = document.querySelector<HTMLButtonElement>('button.profile-extra');
  expect(toggle?.textContent.trim()).toBe('Show misc. data (1 value)');
  expect(toggle?.getAttribute('aria-expanded')).toBe('false');
  await press(toggle);
  await tick();
  expect(toggle?.getAttribute('aria-expanded')).toBe('true');
  expect(extraKeys()).toEqual(['net.example.mood']);
});

test('renders a flat map field as a collapsed key/value table and anything else as JSON', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: {
        ...emptyProfile,
        extra: [
          { key: 'net.example.links', value: '{"site":"<b>x</b>","age":3,"cat":true}' },
          { key: 'net.example.nested', value: '{"a":{"b":"c"}}' },
        ],
      },
    },
  });
  await tick();

  const toggle = document.querySelector<HTMLButtonElement>('button.profile-extra');
  expect(toggle?.textContent.trim()).toBe('Show misc. data (2 values)');
  expect(document.querySelector('.profile-extra-open')).toBeNull();

  await press(toggle);
  await tick();
  expect(extraKeys()).toEqual(['net.example.links', 'net.example.nested']);

  await openExtra('net.example.links');
  expect(toggle?.textContent.trim()).toBe('net.example.links');
  const rows = [...document.querySelectorAll('.profile-extra-open tr')].map((row) => [
    row.querySelector('th')?.textContent,
    row.querySelector('td')?.textContent,
  ]);
  expect(rows).toEqual([
    ['site', '<b>x</b>'],
    ['age', '3'],
    ['cat', 'true'],
  ]);
  expect(document.querySelector('.profile-extra-open b')).toBeNull();

  await press(toggle);
  await tick();
  await press(toggle);
  await tick();
  await openExtra('net.example.nested');
  expect(document.querySelector('.profile-extra-open table')).toBeNull();
  expect(document.querySelector('.profile-extra-open')?.textContent.trim()).toBe('{"a":{"b":"c"}}');
});

test('an unset animal need defaults to headpats', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: {
        ...emptyProfile,
        animal: { is_animal: 'cat', has_animal: null, animal_need: null },
      },
    },
  });
  await tick();

  expect(document.querySelector('.profile-card-meta .profile-meta-item')?.textContent).toBe(
    'Is cat, give headpats!'
  );
});

test('reserves the metadata row while the profile is still loading', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: null,
    },
  });
  await tick();

  expect(document.querySelectorAll('.profile-card-meta .skeleton')).toHaveLength(2);
});

test('keeps a failed profile silent when the room member still names the user', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: {
        user_id: '@alice:example.org',
        display_name: 'Room Alice',
        real_name: 'Room Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: null,
      failed: true,
    },
  });
  await tick();

  expect(document.querySelector('[role="status"]')).toBeNull();
  expect(document.querySelector('.profile-card-name')?.textContent).toBe('Room Alice');
});

test('collects an optional reason before kicking a member', async () => {
  core.rpc.members.kick.mockResolvedValue(0);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: true,
        can_ban: false,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseModeration('Remove from room');

  const dialog = await screen.findByRole('dialog');
  await user.type(
    within(dialog).getByRole('textbox', { name: 'Reason (optional, shown to the room)' }),
    'spamming links'
  );
  await user.click(within(dialog).getByRole('button', { name: 'Remove from room' }));
  await vi.waitFor(() => {
    expect(core.rpc.members.kick).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      user_id: '@alice:example.org',
      reason: 'spamming links',
      redact_events: false,
    });
  });
});

test('sends no reason when the moderation reason is left blank', async () => {
  core.rpc.members.ban.mockResolvedValue(0);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: false,
        can_ban: true,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseModeration('Ban from room');

  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Ban from room' }));
  await vi.waitFor(() => {
    expect(core.rpc.members.ban).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      user_id: '@alice:example.org',
      reason: null,
      redact_events: false,
    });
  });
});

test("a ban can also delete the member's messages", async () => {
  core.rpc.members.ban.mockResolvedValue(0);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: false,
        can_ban: true,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseModeration('Ban from room');

  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('switch', { name: 'Also delete their messages' }));
  await user.click(within(dialog).getByRole('button', { name: 'Ban and delete messages' }));
  await vi.waitFor(() => {
    expect(core.rpc.members.ban).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      user_id: '@alice:example.org',
      reason: null,
      redact_events: true,
    });
  });
});

test('hides the kick action while the target membership is unknown', async () => {
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: true,
        can_ban: false,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: null,
      profile: emptyProfile,
    },
  });
  await tick();

  await user.click(screen.getByRole('button', { name: 'More actions' }));

  expect(screen.queryByRole('menuitem', { name: /Remove from room/ })).toBeNull();
});

test('offers to remove a user whose pending invite is loaded from the room', async () => {
  core.rpc.members.list.mockResolvedValueOnce([
    {
      user_id: '@alice:example.org',
      display_name: 'Alice',
      real_name: 'Alice',
      real_avatar_url: null,
      avatar_url: null,
      power_level: 0,
      membership: 'invite',
      member_ts: null,
      kicked: false,
      service: false,
    },
  ]);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: true,
        can_ban: false,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: null,
      profile: emptyProfile,
    },
  });

  await openModerate();

  expect(await screen.findByRole('menuitem', { name: /Remove from room/ })).toBeInTheDocument();
  expect(core.rpc.members.list).toHaveBeenCalledWith({
    room_id: '!room:example.org',
    memberships: ['invite'],
  });
});

test('does not load room membership outside a room profile', async () => {
  core.rpc.members.list.mockClear();
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '',
      member: null,
      profile: emptyProfile,
    },
  });
  await tick();

  expect(core.rpc.members.list).not.toHaveBeenCalled();
});

test('shows a permission message when the kick is refused', async () => {
  core.rpc.members.kick.mockRejectedValue(new CoreError({ code: 'denied' }));
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: true,
        can_ban: false,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseModeration('Remove from room');

  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Remove from room' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'You don’t have permission to do that in this room.'
  );
});

test('shows a generic message when the kick fails for another reason', async () => {
  core.rpc.members.kick.mockRejectedValue(new CoreError(transportFailure('e1')));
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: true,
        can_ban: false,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
      },
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseModeration('Remove from room');

  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Remove from room' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'That action could not be completed.'
  );
});

async function openRoleMenu(
  onPowerLevelChange: () => void,
  powerTags: Record<number, { name: string; color: null; icon: null }> = {}
) {
  const instance = render(MentionProfileCard, {
    props: {
      powerTags,
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_post: true,
        can_react: true,
        can_redact_own: true,
        can_redact_others: false,
        can_invite: false,
        can_kick: false,
        can_ban: false,
        can_change_settings: false,
        can_pin: false,
        can_change_join_rule: false,
        can_change_power_levels: true,
        can_manage_children: false,
      },
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
      onPowerLevelChange,
    },
  });
  await tick();

  await chooseAction('Change role');
  return instance;
}

async function changeRoleToModerator(onPowerLevelChange: () => void): Promise<void> {
  const instance = await openRoleMenu(onPowerLevelChange);
  await user.click(await screen.findByRole('menuitem', { name: /Moderator/ }));
  await vi.waitFor(() => {
    expect(core.rpc.members.setUserPowerLevel).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      user_id: '@alice:example.org',
      power_level: 50,
    });
  });
  await Promise.resolve();
  instance.unmount();
}

test('reports a successful role change so the member list can follow it', async () => {
  core.rpc.members.setUserPowerLevel.mockReset().mockResolvedValue(null);
  toastError.mockClear();
  const onPowerLevelChange = vi.fn();

  await changeRoleToModerator(onPowerLevelChange);

  expect(onPowerLevelChange).toHaveBeenCalledWith('!room:example.org', '@alice:example.org', 50);
  expect(toastError).not.toHaveBeenCalled();
});

test('offers the custom roles of the room when changing a role', async () => {
  const instance = await openRoleMenu(vi.fn(), {
    75: { name: 'Steward', color: null, icon: null },
  });

  expect(await screen.findByRole('menuitem', { name: /Steward/ })).toBeInTheDocument();
  instance.unmount();
});

test('toasts a failed role change and reports nothing', async () => {
  core.rpc.members.setUserPowerLevel.mockReset().mockRejectedValue(new Error('forbidden'));
  toastError.mockClear();
  const onPowerLevelChange = vi.fn();
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  await changeRoleToModerator(onPowerLevelChange);

  await vi.waitFor(() => {
    expect(toastError).toHaveBeenCalled();
  });
  expect(onPowerLevelChange).not.toHaveBeenCalled();
});

test('asks before lowering your own role', async () => {
  core.rpc.members.setUserPowerLevel.mockReset().mockResolvedValue(null);
  render(MentionProfileCard, {
    props: {
      userId: '@me:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 100,
      permissions: {
        own_power_level: 100,
        can_change_power_levels: true,
      } as RoomPermissionsView,
      member: {
        user_id: '@me:example.org',
        display_name: 'Me',
        real_name: 'Me',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 100,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseAction('Change role');
  await user.click(await screen.findByRole('menuitem', { name: /Moderator/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Give up your own role?' });
  expect(core.rpc.members.setUserPowerLevel).not.toHaveBeenCalled();

  await user.click(within(dialog).getByRole('button', { name: 'Lower my role' }));
  await vi.waitFor(() => {
    expect(core.rpc.members.setUserPowerLevel).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      user_id: '@me:example.org',
      power_level: 50,
    });
  });
});

test('asks before giving someone a role equal to your own', async () => {
  core.rpc.members.setUserPowerLevel.mockReset().mockResolvedValue(null);
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      ownPowerLevel: 50,
      permissions: {
        own_power_level: 50,
        can_change_power_levels: true,
      } as RoomPermissionsView,
      member: {
        user_id: '@alice:example.org',
        display_name: 'Alice',
        real_name: 'Alice',
        real_avatar_url: null,
        avatar_url: null,
        power_level: 0,
        membership: 'join',
        member_ts: null,
        kicked: false,
        service: false,
      },
      profile: emptyProfile,
    },
  });
  await tick();

  await chooseAction('Change role');
  await user.click(await screen.findByRole('menuitem', { name: /Moderator/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Give Alice your own role?' });
  expect(within(dialog).getByText(/@alice:example\.org/)).toBeInTheDocument();
  expect(core.rpc.members.setUserPowerLevel).not.toHaveBeenCalled();

  await user.click(within(dialog).getByRole('button', { name: 'Give role' }));
  await vi.waitFor(() => {
    expect(core.rpc.members.setUserPowerLevel).toHaveBeenCalledWith({
      room_id: '!room:example.org',
      user_id: '@alice:example.org',
      power_level: 50,
    });
  });
});

test('offers Block only once relations say whether the user is already blocked', async () => {
  let resolve: (value: { mutual_rooms: MutualRoomView[]; ignored: boolean }) => void = () => {};
  core.userRelations.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });
  await user.click(screen.getByRole('button', { name: 'More actions' }));

  expect(screen.queryByRole('menuitem', { name: /Block user/ })).toBeNull();

  resolve({ mutual_rooms: [], ignored: true });

  expect(await screen.findByRole('menuitem', { name: /Unblock user/ })).toBeInTheDocument();
});

test('offers a retry when mutual rooms fail to load', async () => {
  core.userRelations.mockRejectedValueOnce(new Error('offline'));
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });

  await user.click(await screen.findByRole('button', { name: 'Retry mutual rooms' }));

  expect(await screen.findByText('No mutual rooms')).toBeInTheDocument();
  expect(core.userRelations).toHaveBeenCalledTimes(2);
});

test('lists mutual rooms in a menu of their own, with direct messages last', async () => {
  core.userRelations.mockResolvedValueOnce({
    mutual_rooms: [
      { room_id: '!dm:example.org', name: 'Alice', is_space: false },
      { room_id: '!general:example.org', name: 'General', is_space: false },
      { room_id: '!space:example.org', name: 'Space', is_space: true },
    ],
    ignored: false,
  });
  render(MentionProfileCard, {
    props: {
      userId: '@alice:example.org',
      roomId: '!room:example.org',
      member: null,
      profile: emptyProfile,
    },
  });
  await user.click(await screen.findByRole('button', { name: /3 mutual rooms/ }));
  await tick();
  await tick();

  const names = [...document.querySelectorAll('.profile-mutual-name')].map(
    (node) => node.textContent
  );
  expect(names).toEqual(['Space', 'General', 'Alice']);
  expect(document.querySelector('.profile-card-bio')).toBeNull();
});

test('shows a misc field in full as JSON with developer tools on, and a preview without', async () => {
  const value = JSON.stringify({ site: 'x'.repeat(300) });
  const open = async () => {
    const instance = render(MentionProfileCard, {
      props: {
        userId: '@alice:example.org',
        roomId: '!room:example.org',
        member: null,
        profile: { ...emptyProfile, extra: [{ key: 'net.example.links', value }] },
      },
    });
    await tick();
    await press(document.querySelector('button.profile-extra'));
    await tick();
    await press(document.querySelector('.profile-keys button'));
    await tick();
    return instance;
  };

  preferences.developerTools = true;
  const instance = await open();
  expect(document.querySelector('.profile-extra-json')?.textContent).toBe(
    JSON.stringify(JSON.parse(value), null, 2)
  );
  instance.unmount();

  preferences.developerTools = false;
  await open();
  expect(document.querySelector('.profile-extra-json')).toBeNull();
  expect(document.querySelector('.profile-extra-open')?.textContent.trim()).toBe(
    value.slice(0, 256)
  );
});

describe('invite and unban follow the membership', () => {
  const permissions = {
    own_power_level: 100,
    can_post: true,
    can_react: true,
    can_redact_own: true,
    can_redact_others: false,
    can_invite: true,
    can_kick: true,
    can_ban: true,
    can_change_settings: false,
    can_pin: false,
    can_change_join_rule: false,
    can_change_power_levels: false,
    can_manage_children: false,
  };
  const memberWith = (membership: 'join' | 'leave' | 'ban') => ({
    user_id: '@alice:example.org',
    display_name: 'Alice',
    real_name: 'Alice',
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership,
    member_ts: null,
    kicked: false,
    service: false,
  });
  const openMenu = async (member: ReturnType<typeof memberWith> | null) => {
    render(MentionProfileCard, {
      props: {
        userId: '@alice:example.org',
        roomId: '!room:example.org',
        ownPowerLevel: 100,
        permissions,
        member,
        profile: emptyProfile,
      },
    });
    await tick();
    await openModerate();
  };

  test('offers Unban, and not Invite or Ban, for a banned member', async () => {
    await openMenu(memberWith('ban'));

    expect(await screen.findByRole('menuitem', { name: /Unban/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Invite/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Ban from room/ })).toBeNull();
  });

  test('offers Invite, and not Unban, for someone who left', async () => {
    await openMenu(memberWith('leave'));

    expect(await screen.findByRole('menuitem', { name: /Invite/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Unban/ })).toBeNull();
  });

  test('offers neither for a member who is in the room', async () => {
    await openMenu(memberWith('join'));

    expect(await screen.findByRole('menuitem', { name: /Remove from room/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Invite/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Unban/ })).toBeNull();
  });
});
