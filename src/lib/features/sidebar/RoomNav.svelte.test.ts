import type { RoomPermissionsView } from '#src/generated/protocol';
// @vitest-environment happy-dom

import { cleanup, render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type {
  LatestEventView,
  NotificationSettingsView,
  RoomListItemView,
  RoomSectionView,
  RoomUnreadView,
} from '#src/generated/protocol';
import { roomNotifications, roomUnread } from '#lib/rooms/unread.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.js';

const roomsFixture = vi.hoisted(() => {
  const fixture = {
    rooms: [] as RoomListItemView[],
    typingUsers: new Map<string, readonly string[]>(),
    byId: (roomId: string | null) => fixture.rooms.find((room) => room.room_id === roomId),
    notificationOverride: () => null,
    unreadFor: (room: RoomListItemView) => roomUnread(room),
    sections: new Map<string, RoomSectionView>(),
    badges: new Map<string, RoomUnreadView>(),
    section: (key: string): RoomSectionView =>
      fixture.sections.get(key) ?? {
        key,
        favourites: [],
        rooms: fixture.rooms.map((room) => room.room_id),
        subspaces: [],
        calendars: [],
        invites: [],
        unread: { unread: 0, notifying: 0, highlight: 0, marked: false },
        unread_rooms: [],
        descendants: [],
      },
    badgeUnreadFor: (room: RoomListItemView): RoomUnreadView =>
      fixture.badges.get(room.room_id) ?? { unread: 0, notifying: 0, highlight: 0, marked: false },
    quietRoomIds: new Set<string>(),
    notificationsFor: (room: RoomListItemView) => roomNotifications(room),
  };
  return fixture;
});

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { goto } from '#lib/test-support/app-navigation.js';
import { visit } from '#lib/test-support/app-state.js';
vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import { roomView } from '#lib/test-support/room-views.js';
const notificationSettings =
  vi.fn<(params: { room_id: string }) => Promise<NotificationSettingsView>>();
Object.assign(core.rpc.notifications, { settings: notificationSettings });
vi.mock('$app/paths', () => ({
  resolve: (path: string, params: Record<string, string> = {}) => {
    const resolved = (path.startsWith('/') ? path : `/${path}`).replace(
      /\[([^\]]+)\]/g,
      (_, key: string) => params[key] ?? key
    );
    return resolved.startsWith('/(app)') ? resolved.slice('/(app)'.length) : resolved;
  },
}));
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => roomsFixture,
}));
const presenceFixture = vi.hoisted(() => ({
  entry: null as { statusMessage: string | null } | null,
}));

vi.mock('#lib/rooms/presence.svelte.js', () => ({
  usePresenceStore: () => ({ get: () => presenceFixture.entry, peek: () => presenceFixture.entry }),
}));

import {
  badgeView,
  sectionView,
  treeCategory,
  treeLink,
  treeRoom,
} from '#lib/test-support/room-sections.js';
import { restoredRoomPath } from '#lib/rooms/last-room.js';
import RoomNavHarness from './RoomNavHarness.test.svelte';
import { visibleRoomSection } from './visible-rooms.svelte.js';

const realObserver = globalThis.IntersectionObserver;

function makeRoom(overrides: Partial<RoomListItemView>): RoomListItemView {
  return roomView({
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    ...overrides,
  });
}

function listSections(...sections: RoomSectionView[]): void {
  roomsFixture.sections = new Map(sections.map((section) => [section.key, section]));
}

function listBadges(entries: Record<string, Partial<RoomUnreadView>>): void {
  roomsFixture.badges = new Map(
    Object.entries(entries).map(([id, counts]) => {
      const { counts: full } = badgeView(id, counts);
      return [id, full];
    })
  );
}

function roomNames(): string[] {
  return Array.from(document.querySelectorAll('.room-row .room-name')).map(
    (node) => node.textContent
  );
}

async function mountNav(props: Record<string, unknown> = {}) {
  const instance = render(RoomNavHarness, { props });
  await tick();
  return instance;
}

const user = userEvent.setup();
const row = (name: string) => screen.getByRole('treeitem', { name: new RegExp(`^${name}`) });

async function openMenu(name: string): Promise<void> {
  await user.pointer({ keys: '[MouseRight]', target: screen.getByText(name) });
}

beforeEach(() => {
  visit('/home', {});
  core.session = { user_id: '@me:example.org' };
  roomsFixture.rooms = [];
  roomsFixture.sections = new Map();
  roomsFixture.badges = new Map();
  presenceFixture.entry = null;
  core.profile.mockReset();
  core.profile.mockReturnValue(null);
  core.rpc.members.permissions.mockReset();
  core.rpc.members.permissions.mockResolvedValue({
    can_invite: false,
    can_manage_children: false,
  } as RoomPermissionsView);
  core.rpc.room_state.banner.mockReset();
  core.rpc.room_state.banner.mockResolvedValue(null);
  notificationSettings.mockReset();
  notificationSettings.mockResolvedValue({ room: null, default: 'mentions' });
});

afterEach(() => {
  vi.useRealTimers();
  mediaViewerState.close();
  setPreference('showBridgeBadges', true);
  setPreference('showHome', false);
  setPreference('roomSort', 'recent');
  setPreference('directSort', 'recent');
  setPreference('showRoomIcon', 'always');
  setPreference('voiceParticipantPlacement', 'both');
  setPreference('showDmTopics', true);
  setPreference('messagePreviews', 'off');
  globalThis.IntersectionObserver = realObserver;
});

test.each([
  ['room', false],
  ['space', true],
])('enables Invite in a %s context menu when the user can invite', async (_, isSpace) => {
  const leaf = {
    room_id: '!leaf:example.org',
    via: [],
    order: null,
    origin_server_ts: 1,
    suggested: false,
    private: false,
  };
  const target = makeRoom({
    room_id: '!plain:example.org',
    name: 'Plain',
    room_kind: isSpace ? 'space' : 'text',
    space_children: isSpace ? [leaf] : [],
  });
  roomsFixture.rooms = isSpace
    ? [
        makeRoom({
          room_id: '!root:example.org',
          name: 'Root',
          room_kind: 'space',
          space_children: [
            {
              room_id: target.room_id,
              via: [],
              order: null,
              origin_server_ts: 1,
              suggested: false,
              private: false,
            },
          ],
        }),
        target,
        makeRoom({ room_id: leaf.room_id, name: 'Leaf' }),
      ]
    : [target];
  if (isSpace) {
    visit('/space/!root%3Aexample.org', { spaceId: '!root:example.org' });
    listSections(
      sectionView('!root:example.org', {
        subspaces: [treeCategory(target.room_id, 0, [treeRoom(leaf.room_id, 1)])],
      })
    );
  }
  core.rpc.members.permissions.mockResolvedValue({
    can_invite: true,
    can_manage_children: false,
  } as RoomPermissionsView);
  await mountNav();

  await openMenu('Plain');

  await vi.waitFor(() => {
    expect(core.rpc.members.permissions).toHaveBeenCalledWith({ room_id: '!plain:example.org' });
  });
  const invite = await screen.findByRole('menuitem', { name: /room\.menuInvite/ });
  await vi.waitFor(() => {
    expect(invite).not.toHaveAttribute('data-disabled');
  });
});

test('the space header menu invites to the space when the user may', async () => {
  visit('/space/!root%3Aexample.org', { spaceId: '!root:example.org' });
  roomsFixture.rooms = [
    makeRoom({ room_id: '!root:example.org', name: 'Root', room_kind: 'space' }),
  ];
  listSections(sectionView('!root:example.org', {}));
  core.rpc.members.permissions.mockResolvedValue({ can_invite: true } as RoomPermissionsView);
  await mountNav();

  await user.click(screen.getByRole('button', { name: 'nav.spaceListOptions' }));
  const invite = await screen.findByRole('menuitem', { name: /room\.menuInvite/ });
  expect(core.rpc.members.permissions).toHaveBeenCalledWith({ room_id: '!root:example.org' });
  await vi.waitFor(() => {
    expect(invite).not.toHaveAttribute('data-disabled');
  });
  await user.click(invite);

  expect(await screen.findByRole('dialog', { name: 'room.inviteTitle' })).toBeInTheDocument();
});

test('nests subspaces with thread lines and links past the depth limit to the lobby', async () => {
  visit('/space/!root%3Aexample.org', { spaceId: '!root:example.org' });
  const edge = (roomId: string) => ({
    room_id: roomId,
    via: [],
    order: null,
    origin_server_ts: 1,
    suggested: false,
    private: false,
  });
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!root:example.org',
      name: 'Root',
      room_kind: 'space',
      space_children: [edge('!one:example.org')],
    }),
    makeRoom({
      room_id: '!one:example.org',
      name: 'One',
      room_kind: 'space',
      space_children: [edge('!two:example.org')],
    }),
    makeRoom({
      room_id: '!two:example.org',
      name: 'Two',
      room_kind: 'space',
      space_children: [edge('!deep:example.org'), edge('!three:example.org')],
    }),
    makeRoom({
      room_id: '!three:example.org',
      name: 'Three',
      room_kind: 'space',
      space_children: [edge('!deepest:example.org')],
    }),
    makeRoom({ room_id: '!deep:example.org', name: 'Deep' }),
    makeRoom({ room_id: '!deepest:example.org', name: 'Deepest' }),
  ];

  listSections(
    sectionView('!root:example.org', {
      subspaces: [
        treeCategory('!one:example.org', 0, [
          treeCategory('!two:example.org', 0, [
            treeRoom('!deep:example.org', 1),
            treeLink('!three:example.org', 1),
          ]),
        ]),
      ],
    })
  );
  await mountNav();
  const deep = row('Deep');
  expect(deep.style.getPropertyValue('--room-depth')).toBe('1');
  expect(deep.parentElement?.querySelectorAll('.thread-line, .thread-elbow')).toHaveLength(2);

  const link = row('Three');
  expect(link).toHaveAttribute('href', '/space/!three%3Aexample.org/lobby');
  expect(link.parentElement?.querySelectorAll('.thread-line')).toHaveLength(0);
  expect(link.parentElement?.querySelectorAll('.thread-elbow')).toHaveLength(1);
  expect(roomNames()).not.toContain('Deepest');
});

test('each page renders its section in the order the core lists it', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A' }),
    makeRoom({ room_id: '!b:example.org', name: 'B' }),
    makeRoom({ room_id: '!c:example.org', name: 'C', is_direct: true }),
    makeRoom({ room_id: '!d:example.org', name: 'D', is_direct: true }),
  ];
  listSections(
    sectionView('home', { rooms: ['!d:example.org', '!b:example.org', '!c:example.org'] }),
    sectionView('unspaced', { rooms: ['!b:example.org', '!a:example.org'] }),
    sectionView('direct', { rooms: ['!d:example.org', '!c:example.org'] })
  );

  const home = await mountNav();
  expect(roomNames()).toEqual(['D', 'B', 'C']);
  home.unmount();

  visit('/rooms');
  const unspaced = await mountNav();
  expect(roomNames()).toEqual(['B', 'A']);
  unspaced.unmount();

  visit('/direct');
  await mountNav();
  expect(roomNames()).toEqual(['D', 'C']);
});

test('a space lists the favourite the core lifted out of its subspace', async () => {
  visit('/space/!root%3Aexample.org', { spaceId: '!root:example.org' });
  roomsFixture.rooms = [
    makeRoom({ room_id: '!root:example.org', name: 'Root', room_kind: 'space' }),
    makeRoom({ room_id: '!top:example.org', name: 'Top' }),
    makeRoom({ room_id: '!deep:example.org', name: 'Deep', tags: ['favourite'] }),
  ];
  listSections(
    sectionView('!root:example.org', {
      favourites: ['!deep:example.org'],
      rooms: ['!top:example.org'],
    })
  );

  await mountNav();
  expect(roomNames()).toEqual(['Deep', 'Top']);
  expect(row('Deep')).toHaveAttribute('href', '/space/!root%3Aexample.org/!deep%3Aexample.org');
});

test('room switching keys land where the shown rows link, even off a room page', async () => {
  const child = makeRoom({ room_id: '!child:example.org', name: 'Child' });
  const dm = makeRoom({ room_id: '!dm:example.org', name: 'Chat', is_direct: true });
  const edge = (roomId: string) => ({
    room_id: roomId,
    via: [],
    order: null,
    origin_server_ts: 1,
    suggested: false,
    private: false,
  });
  const space = makeRoom({
    room_id: '!space:example.org',
    name: 'Space',
    room_kind: 'space',
    space_children: [edge(child.room_id), { ...edge(dm.room_id), private: true }],
  });
  roomsFixture.rooms = [space, child, dm];
  const rooms = [child.room_id, dm.room_id];
  listSections(sectionView('home', { rooms }), sectionView(space.room_id, { rooms }));
  const jumpPath = (roomId: string) =>
    restoredRoomPath(roomsFixture.rooms, roomId, visibleRoomSection(), true, () => rooms);

  setPreference('showHome', true);
  visit('/inbox');
  const home = await mountNav();
  expect(row('Child')).toHaveAttribute('href', '/home/!child%3Aexample.org');
  expect(row('Chat')).toHaveAttribute('href', '/home/!dm%3Aexample.org');
  expect(jumpPath(child.room_id)).toBe(row('Child').getAttribute('href'));
  expect(jumpPath(dm.room_id)).toBe(row('Chat').getAttribute('href'));
  home.unmount();

  visit('/space/!space%3Aexample.org', { spaceId: space.room_id });
  await mountNav();
  expect(row('Chat')).toHaveAttribute('href', '/space/!space%3Aexample.org/!dm%3Aexample.org');
  expect(jumpPath(child.room_id)).toBe(row('Child').getAttribute('href'));
  expect(jumpPath(dm.room_id)).toBe(row('Chat').getAttribute('href'));
});

test('a room listed by a space section links through that space', async () => {
  visit('/space/!root%3Aexample.org', { spaceId: '!root:example.org' });
  roomsFixture.rooms = [
    makeRoom({ room_id: '!root:example.org', name: 'Root', room_kind: 'space' }),
    makeRoom({ room_id: '!old:example.org', name: 'Old room', is_tombstoned: true }),
  ];
  listSections(sectionView('!root:example.org', { rooms: ['!old:example.org'] }));

  await mountNav();

  expect(roomNames()).toEqual(['Old room']);
  expect(row('Old room')).toHaveAttribute('href', '/space/!root%3Aexample.org/!old%3Aexample.org');
});

test('a row shows the badge the core gives it and none otherwise', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!silent:example.org', name: 'Silent', unread: 3 }),
    makeRoom({ room_id: '!quiet:example.org', name: 'Quiet', unread: 6 }),
    makeRoom({ room_id: '!pinged:example.org', name: 'Pinged', unread: 6, highlight: 2 }),
  ];
  listBadges({
    '!quiet:example.org': { unread: 6 },
    '!pinged:example.org': { unread: 2, highlight: 2 },
  });

  await mountNav();
  expect(row('Silent').querySelector('.unread-badge')).not.toBeInTheDocument();
  expect(row('Quiet').querySelector('.unread-badge-dot')).toBeInTheDocument();
  expect(row('Quiet').querySelector('.unread-badge-count')).not.toBeInTheDocument();
  expect(within(row('Pinged')).getByText('2')).toHaveClass('unread-badge-count');
});

test('a space you cannot add rooms to does not show a create action', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!space:example.org', name: 'Design', room_kind: 'space' }),
  ];
  visit('/space/!space:example.org', { spaceId: '!space:example.org' });

  await mountNav();
  expect(screen.queryByRole('button', { name: 'nav.newMenu' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'nav.findOrJoin' })).not.toBeInTheDocument();

  roomsFixture.rooms = [
    makeRoom({
      room_id: '!space:example.org',
      name: 'Design',
      room_kind: 'space',
      can_manage_children: true,
    }),
  ];
  cleanup();
  await mountNav();
  expect(screen.getByRole('button', { name: 'nav.newMenu' })).toBeInTheDocument();
});

async function expectBanner(source: string, name: string): Promise<void> {
  await user.click(await screen.findByRole('button', { name: `common.viewBanner:${name}` }));
  expect(mediaViewerState.standaloneItem).toMatchObject({ source, filename: name });
  mediaViewerState.close();
}

test('room switches ignore late banner responses and reuse the space fallback', async () => {
  const first = Promise.withResolvers<string | null>();
  const revisit = Promise.withResolvers<string | null>();
  roomsFixture.rooms = [
    makeRoom({ room_id: '!space:example.org', name: 'Design', room_kind: 'space' }),
    makeRoom({ room_id: '!first:example.org', name: 'First' }),
    makeRoom({ room_id: '!second:example.org', name: 'Second' }),
  ];
  visit('/space/!space:example.org', { spaceId: '!space:example.org' });
  core.rpc.room_state.banner.mockImplementation(({ room_id }) => {
    if (room_id === '!space:example.org') return Promise.resolve('mxc://example.org/space');
    return room_id === '!first:example.org' ? first.promise : Promise.resolve(null);
  });

  const view = await mountNav({ roomId: '!first:example.org' });
  await expectBanner('mxc://example.org/space', 'Design');
  await view.rerender({ roomId: '!second:example.org' });
  first.resolve('mxc://example.org/stale');
  await tick();
  await tick();
  await expectBanner('mxc://example.org/space', 'Design');

  core.rpc.room_state.banner.mockImplementation(() => revisit.promise);
  await view.rerender({ roomId: '!first:example.org' });
  await expectBanner('mxc://example.org/space', 'Design');
  revisit.resolve('mxc://example.org/current');
  await expectBanner('mxc://example.org/current', 'First');
  expect(
    core.rpc.room_state.banner.mock.calls.filter(
      ([params]) => params.room_id === '!space:example.org'
    )
  ).toHaveLength(1);

  core.rpc.room_state.banner.mockResolvedValue(null);
  await view.rerender({ roomId: '!second:example.org' });
  await expectBanner('mxc://example.org/space', 'Design');

  await view.rerender({ roomId: undefined });
  await expectBanner('mxc://example.org/space', 'Design');
});

test('a collapsed row is named after its room and says what is unread', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!unread:example.org', name: 'Garden', unread: 4 }),
    makeRoom({ room_id: '!read:example.org', name: 'Kitchen' }),
  ];
  listBadges({ '!unread:example.org': { unread: 4 } });

  await mountNav({ collapsed: true });
  expect(screen.getByRole('treeitem', { name: /Garden.*nav\.unreadMessages:4/ })).toBeVisible();
  expect(screen.getByRole('treeitem', { name: 'Kitchen' })).toBeVisible();
});

test('a live voice room shows each participant avatar once in the list beneath it', async () => {
  setPreference('voiceParticipantPlacement', 'below');
  observeImmediately();
  core.profile.mockImplementation((userId: string) => ({
    user_id: userId,
    display_name: userId === '@alice:example.org' ? 'Alice' : 'Bob',
    avatar_url: `blob:avatar-${userId}`,
  }));
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!voice:example.org',
      name: 'Voice',
      room_kind: 'voice',
      call_participants: ['@alice:example.org', '@bob:example.org'],
    }),
  ];

  await mountNav();
  await vi.waitFor(() => {
    expect(document.querySelector('.call-participant-list')?.textContent).toContain('Alice');
  });

  const list = screen.getByRole('list', { name: 'nav.voiceLive:2' });
  for (const name of ['Alice', 'Bob']) {
    const avatarUrl = `blob:avatar-@${name.toLowerCase()}:example.org`;
    const avatar = within(list).getByRole('button', { name }).querySelector('img');
    expect(avatar).toHaveAttribute('src', avatarUrl);
    expect(document.querySelectorAll(`img[src="${avatarUrl}"]`)).toHaveLength(1);
  }
});

test('a user in a voice room on two devices is listed once per device', async () => {
  observeImmediately();
  core.profile.mockReturnValue({ display_name: 'Alice', avatar_url: null });
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!voice:example.org',
      name: 'Voice',
      room_kind: 'voice',
      call_participants: ['@alice:example.org', '@alice:example.org'],
    }),
  ];

  await mountNav();
  await vi.waitFor(() => {
    expect(document.querySelectorAll('.call-participant-list li')).toHaveLength(2);
  });
});

function observeImmediately(): void {
  globalThis.IntersectionObserver = class {
    #callback: IntersectionObserverCallback;
    disconnect = () => {};
    unobserve = () => {};
    takeRecords = () => [];
    root = null;
    rootMargin = '';
    thresholds = [];
    constructor(callback: IntersectionObserverCallback) {
      this.#callback = callback;
    }
    observe() {
      this.#callback([{ isIntersecting: true }] as IntersectionObserverEntry[], this as never);
    }
  } as unknown as typeof IntersectionObserver;
}

function roomTopics(): (string | null)[] {
  return Array.from(document.querySelectorAll('.room-row .room-topic')).map(
    (node) => node.textContent
  );
}

test('does not show our own or an arbitrary target status on a DM row', async () => {
  visit('/direct');
  presenceFixture.entry = { statusMessage: 'My status' };
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!self:example.org',
      name: 'Self',
      is_direct: true,
      direct_targets: ['@me:example.org'],
    }),
    makeRoom({
      room_id: '!group:example.org',
      name: 'Group',
      is_direct: true,
      direct_targets: ['@alice:example.org', '@bob:example.org'],
    }),
  ];
  await mountNav();
  expect(roomTopics()).toEqual([]);
});

test.each([
  ['off', []],
  ['direct', ['See you at noon']],
  ['rooms', ['Deploy is green']],
  ['all', ['See you at noon', 'Deploy is green']],
] as const)(
  'message previews set to %s show the latest message under the name',
  async (mode, expected) => {
    visit('/home');
    setPreference('showHome', true);
    setPreference('messagePreviews', mode);
    roomsFixture.rooms = [
      makeRoom({
        room_id: '!dm:example.org',
        name: 'Bob',
        is_direct: true,
        direct_targets: ['@bob:example.org'],
        latest_event: latest('See you at noon', 2),
      }),
      makeRoom({
        room_id: '!ops:example.org',
        name: 'Ops',
        latest_event: latest('Deploy is green', 1),
      }),
    ];
    await mountNav();
    await tick();

    expect(roomTopics()).toEqual(expected);
  }
);

function latest(
  body: string,
  timestamp: number,
  overrides: Partial<LatestEventView> = {}
): LatestEventView {
  return {
    sender: '@bob:example.org',
    own: false,
    sender_label: null,
    kind: 'text',
    body,
    emotes: [],
    timestamp,
    sending: false,
    event_id: `$${timestamp}`,
    ...overrides,
  };
}

test.each([
  ['off', null, 'invite'],
  ['private', null, 'public'],
  ['on', 'off', 'invite'],
] as const)(
  "a custom emote in a message preview stays text when media previews are %s and the room's own %s in a %s room",
  async (level, roomLevel, joinRule) => {
    visit('/home');
    setPreference('showHome', true);
    setPreference('messagePreviews', 'all');
    setPreference('mediaAutoLoad', level);
    onTestFinished(() => {
      setPreference('mediaAutoLoad', 'on');
    });
    roomsFixture.rooms = [
      makeRoom({
        room_id: '!r:example.org',
        name: 'Room',
        join_rule: joinRule,
        media_previews: roomLevel,
        latest_event: latest('hi :blob:', 1, {
          emotes: [{ alt: ':blob:', source: 'mxc://example.org/blob', offset: 3 }],
        }),
      }),
    ];
    await mountNav();
    await tick();

    expect(roomTopics()).toEqual(['hi :blob:']);
    expect(document.querySelector('.room-row .room-topic .preview-emote')).toBeNull();
  }
);

test('a muted room marked unread by hand keeps its dot and no count', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!muted:example.org',
      name: 'Muted',
      unread: 9,
      marked_unread: true,
      notification: { room: 'mute', default: 'all' },
    }),
  ];
  listBadges({ '!muted:example.org': { marked: true } });

  await mountNav();
  expect(row('Muted').querySelector('.unread-badge-dot')).toBeInTheDocument();
  expect(row('Muted').querySelector('.unread-badge-count')).not.toBeInTheDocument();
});

test('a room whose parent space we are not in offers its preview without joining', async () => {
  roomsFixture.rooms = [makeRoom({ room_id: '!plain:example.org', name: 'Plain' })];
  const unjoinedSpaceParents = vi.fn(() =>
    Promise.resolve([{ room_id: '!parent:example.org', via: ['example.org'] }])
  );
  const roomPreview = vi.fn(() => Promise.resolve({ name: 'Parent' }));
  const joinRoom = vi.fn(() => Promise.resolve('!parent:example.org'));
  Object.assign(core.rpc.rooms, { preview: roomPreview, join: joinRoom });
  Object.assign(core.rpc.spaces, { unjoinedSpaceParents });
  await mountNav();

  await openMenu('Plain');
  const joinSpace = await screen.findByRole('menuitem', { name: 'room.menuJoinSpace' });
  await vi.waitFor(() => {
    expect(joinSpace).not.toHaveAttribute('data-disabled');
  });
  await user.click(joinSpace);
  const join = await screen.findByRole('menuitem', {
    name: 'Parent',
  });
  await user.click(join);

  expect(unjoinedSpaceParents).toHaveBeenCalledWith({ room_id: '!plain:example.org' });
  expect(roomPreview).toHaveBeenCalledWith({
    address: '!parent:example.org',
    via: ['example.org'],
  });
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith('/rooms/!parent%3Aexample.org?via=example.org');
  });
  expect(joinRoom).not.toHaveBeenCalled();
});

test('a row options button opens the shared room menu and closes it again', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!first:example.org', name: 'First' }),
    makeRoom({ room_id: '!second:example.org', name: 'Second' }),
  ];
  await mountNav();

  const triggers = screen.getAllByLabelText('room.menuLabel');
  expect(triggers).toHaveLength(2);
  expect(screen.queryByRole('menu')).toBeNull();

  const [, second] = triggers;
  await user.click(second);

  const menu = await screen.findByRole('menu');
  expect(second).toHaveAttribute('aria-expanded', 'true');
  await vi.waitFor(() => {
    expect(core.rpc.members.permissions).toHaveBeenCalledWith({ room_id: '!second:example.org' });
  });
  expect(within(menu).getByRole('menuitem', { name: /room\.menuSettings/ })).toBeInTheDocument();

  await user.click(second);

  await vi.waitFor(() => {
    expect(screen.queryByRole('menu')).toBeNull();
  });
  expect(second).toHaveAttribute('aria-expanded', 'false');
});

test('the replaced rooms section collapses and stays collapsed', async () => {
  visit('/rooms');
  roomsFixture.rooms = [
    makeRoom({ room_id: '!old:example.org', name: 'Old room', is_tombstoned: true }),
  ];

  const nav = await mountNav();
  const heading = screen.getByRole('button', { name: 'room.replacedTitle 1' });
  expect(heading).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Old room', { selector: '.replaced-name' })).toBeInTheDocument();

  await user.click(heading);
  expect(heading).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Old room', { selector: '.replaced-name' })).toBeNull();
  nav.unmount();

  await mountNav();
  expect(screen.getByRole('button', { name: 'room.replacedTitle 1' })).toHaveAttribute(
    'aria-expanded',
    'false'
  );
  await user.click(screen.getByRole('button', { name: 'room.replacedTitle 1' }));
});

test('the room list is one tree with a single tab stop and the row actions out of the tab order', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alpha' }),
    makeRoom({ room_id: '!b:example.org', name: 'Beta' }),
  ];
  await mountNav();

  const tree = screen.getByRole('tree', { name: 'nav.rooms' });
  expect(
    within(tree)
      .getAllByRole('treeitem')
      .filter((item) => item.tabIndex === 0)
  ).toHaveLength(1);
  expect(row('Alpha')).toHaveAttribute('aria-level', '2');
  for (const trigger of screen.getAllByLabelText('room.menuLabel')) {
    expect(trigger).toHaveAttribute('tabindex', '-1');
  }

  screen.getByRole('treeitem', { name: 'nav.rooms' }).focus();
  await user.keyboard('{ArrowDown}');
  expect(row('Alpha')).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(screen.getByRole('treeitem', { name: 'nav.rooms' })).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(screen.getByRole('treeitem', { name: 'nav.rooms' })).toHaveAttribute(
    'aria-expanded',
    'false'
  );
});
