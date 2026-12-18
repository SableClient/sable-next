import type { RoomPermissionsView } from '#src/generated/protocol';
// @vitest-environment happy-dom

import { render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type {
  CallMemberView,
  CoreEvent,
  RoomListItemView,
  RoomSectionsUpdate,
} from '#src/generated/protocol';
import { CallSession } from '#lib/features/call/call-session.svelte.js';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/features/call/call-telemetry.js', () => ({ CallTelemetry: vi.fn() }));

import { visit } from '#lib/test-support/app-state.js';
import { navigated } from '#lib/test-support/app-navigation.js';
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
const fixture = vi.hoisted(() => ({
  roomList: null as RoomList | null,
  call: null as CallSession | null,
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => fixture.roomList,
}));
const sidebarFixture = vi.hoisted(() => ({
  items: [] as { kind: 'space'; room_id: string }[],
}));
vi.mock('#lib/spaces/sidebar-layout.svelte.js', () => ({
  useSpaceSidebar: () => ({ items: sidebarFixture.items, openFolders: new Set() }),
}));
vi.mock('#lib/features/call/call-session.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCallSession: () => fixture.call ?? { active: false, roomId: null },
}));
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

core.rpc.members.permissions.mockResolvedValue({
  can_manage_children: false,
} as RoomPermissionsView);

import SidebarNav from './SidebarNavHarness.test.svelte';
import { RoomList } from '#lib/rooms/room-list.svelte.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { badgeView, sectionsUpdate, sectionView } from '#lib/test-support/room-sections.js';

beforeEach(() => {
  visit('/rooms');
});

afterEach(() => {
  localStorage.clear();
  sidebarFixture.items = [];
  fixture.call = null;
});

function space(roomId = '!space:example.org', name = 'Space'): RoomListItemView {
  return withCounts({
    room_id: roomId,
    canonical_alias: null,
    name,
    topic: null,
    topic_html: null,
    topic_preview: null,
    avatar_url: null,
    is_direct: false,
    direct_targets: [],
    group_members: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    room_kind: 'space',
    is_tombstoned: false,
    call_participants: [],
    screen_sharers: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    can_manage_children: false,
    space_children: [],
    bridge: null,
    media_previews: null,
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
  });
}

async function startRoomList(core: CoreClient): Promise<RoomList> {
  const roomList = new RoomList(core);
  fixture.roomList = roomList;
  onTestFinished(() => {
    roomList.stop();
    fixture.roomList = null;
  });
  await roomList.start();
  return roomList;
}

function fixtureCore(rooms: RoomListItemView[]) {
  const listeners = new Set<(event: CoreEvent) => void>();
  const client = {
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    rpc: {
      timeline: {
        subscribeRoomList: () => Promise.resolve({ subscription: 1, rooms }),
        unsubscribe: () => Promise.resolve(),
      },
      notifications: {
        settings: () => Promise.resolve({ room: null, default: 'all' }),
      },
    },
  } as unknown as CoreClient;
  const emit = (sections: RoomSectionsUpdate | null, diffs: object[] = []) => {
    for (const listener of listeners)
      listener({ type: 'room_list_diff', subscription: 1, diffs, sections } as CoreEvent);
  };
  return { client, emit };
}

test.each([false, true])(
  'keeps voice channel avatars in sync with the joined call (mobile: %s)',
  async (mobile) => {
    const voice: RoomListItemView = {
      ...space('!games:example.org', 'Good Games'),
      room_kind: 'voice',
    };
    const empty = { ...voice, room_id: '!empty:example.org', name: 'Empty', display_name: 'Empty' };
    const { client, emit } = fixtureCore([voice, empty]);
    await startRoomList(client);
    emit(sectionsUpdate([sectionView('unspaced', { rooms: [voice.room_id, empty.room_id] })]));
    const call = new CallSession(client);
    fixture.call = call;
    call.lifecycle = 'active';
    call.roomId = voice.room_id;
    const member = (name: string): CallMemberView => ({
      user_id: `@${name}:example.org`,
      identity: name,
      device_id: 'phone',
      backend_id: null,
      joined_ts: 1,
      screen_sharing: false,
      deafened: false,
      unverified_device: false,
    });
    const alice = member('alice');
    const bob = member('bob');
    call.members = [alice, bob];
    render(SidebarNav, { mobile });

    const list = screen.getByRole('list', { name: 'nav.voiceLive:2' });
    expect(list.previousElementSibling).toHaveTextContent('Good Games');
    expect(within(list).getByRole('button', { name: alice.user_id })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: bob.user_id })).toBeInTheDocument();
    expect(list.querySelectorAll('.avatar-root')).toHaveLength(2);
    call.members = [alice];
    await tick();
    expect(within(list).queryByRole('button', { name: bob.user_id })).not.toBeInTheDocument();
    expect(list.querySelectorAll('.avatar-root')).toHaveLength(1);
    expect(screen.getByRole('treeitem', { name: /Good Games/ })).toHaveTextContent('1');
  }
);

function railOrder(names: readonly string[]): (string | null)[] {
  return screen
    .getAllByRole('treeitem')
    .map((link) => link.getAttribute('aria-label'))
    .filter((name) => name !== null && names.includes(name));
}

test.each([false, true])(
  'updates the room banner after sidebar navigation and leaves the space banner to a lobby beside it (mobile: %s)',
  async (mobile) => {
    const child: RoomListItemView = { ...space('!child:example.org', 'Child'), room_kind: 'text' };
    const { client } = fixtureCore([space(), child]);
    await startRoomList(client);
    core.rpc.room_state.banner.mockImplementation(({ room_id }) =>
      Promise.resolve(
        room_id === child.room_id ? 'mxc://example.org/room' : 'mxc://example.org/space'
      )
    );
    onTestFinished(() => {
      core.rpc.room_state.banner.mockResolvedValue(null);
    });
    const params = { spaceId: '!space:example.org', roomId: child.room_id };
    visit('/space/!space:example.org/!child:example.org', params);
    render(SidebarNav, { mobile });

    expect(
      await screen.findByRole('button', { name: 'common.viewBanner:Child' })
    ).toBeInTheDocument();

    visit('/search');
    navigated();
    expect(
      await screen.findByRole('button', { name: 'common.viewBanner:Space' })
    ).toBeInTheDocument();

    visit('/space/!space:example.org/!child:example.org', params);
    navigated();
    expect(
      await screen.findByRole('button', { name: 'common.viewBanner:Child' })
    ).toBeInTheDocument();

    visit('/space/!space:example.org/lobby', { spaceId: '!space:example.org' });
    navigated();
    if (mobile) {
      expect(
        await screen.findByRole('button', { name: 'common.viewBanner:Space' })
      ).toBeInTheDocument();
    } else {
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: /^common\.viewBanner:/ })).toBeNull();
      });
    }
  }
);

test.each([
  ['/rooms', {}, '/create-room', ['Unspaced']],
  ['/direct', {}, '/create-room', ['Alice']],
  ['/create-room', {}, '/create-room', ['Unspaced']],
  ['/home', {}, '/create-room', ['Child', 'Unspaced', 'Alice']],
  [
    '/space/!space%3Aexample.org/lobby',
    { spaceId: '!space:example.org' },
    '/create-room',
    ['Child'],
  ],
  [
    '/space/!space%3Aexample.org/lobby',
    { spaceId: '!space:example.org' },
    '/space/!space%3Aexample.org/create-room',
    ['Child'],
  ],
])(
  'keeps the room list from %s while creating a room (%#)',
  async (path, params, target, names) => {
    const child = { ...space('!child:example.org', 'Child'), room_kind: 'text' };
    const parent = {
      ...space(),
      space_children: [
        {
          room_id: child.room_id,
          via: ['example.org'],
          order: null,
          origin_server_ts: 1,
          suggested: false,
        },
      ],
    };
    const rooms = [
      parent,
      child,
      { ...space('!unspaced:example.org', 'Unspaced'), room_kind: 'text' },
      { ...space('!dm:example.org', 'Alice'), room_kind: 'text', is_direct: true },
    ];
    const { client, emit } = fixtureCore(rooms as RoomListItemView[]);
    await startRoomList(client);
    emit(
      sectionsUpdate([
        sectionView('home', { rooms: [child.room_id, '!unspaced:example.org', '!dm:example.org'] }),
        sectionView('unspaced', { rooms: ['!unspaced:example.org'] }),
        sectionView('direct', { rooms: ['!dm:example.org'] }),
        sectionView(parent.room_id, { rooms: [child.room_id] }),
      ])
    );
    visit(path, params);
    render(SidebarNav);
    await tick();

    const roomNames = () =>
      Array.from(document.querySelectorAll('.room-row .room-name'), (node) => node.textContent);
    expect(roomNames()).toEqual(names);

    visit(target, target.startsWith('/space/') ? params : {});
    navigated();
    await tick();

    expect(roomNames()).toEqual(names);

    visit('/rooms');
    navigated();
    await tick();

    expect(roomNames()).toEqual(['Unspaced']);
  }
);

test('adds an incoming unread DM to the navbar and removes it when read', async () => {
  const room: RoomListItemView = {
    ...space('!dm:example.org', 'Alice'),
    room_kind: 'text',
    is_direct: true,
    direct_targets: ['@alice:example.org'],
    group_members: [],
  };
  const { client: core, emit } = fixtureCore([room]);
  await startRoomList(core);
  render(SidebarNav, { mobile: true });
  await tick();

  expect(screen.queryByRole('treeitem', { name: 'Alice' })).not.toBeInTheDocument();

  const incoming = withCounts({
    ...room,
    unread: 1,
    notifying: 1,
    latest_event: {
      sender: '@alice:example.org',
      own: false,
      sender_label: null,
      kind: 'text',
      body: 'Hello',
      emotes: [],
      timestamp: 1000,
      sending: false,
      event_id: '$message',
    },
  });
  emit(
    sectionsUpdate(
      [
        sectionView('direct', {
          rooms: [room.room_id],
          unread_rooms: [room.room_id],
          unread: { unread: 1, notifying: 1, highlight: 0, marked: false, partial: false },
        }),
      ],
      { badges: [badgeView(room.room_id, { unread: 1, notifying: 1 })] }
    ),
    [{ op: 'set', index: 0, value: incoming }]
  );
  await tick();

  const dm = screen.getByRole('treeitem', { name: 'Alice' });
  expect(dm).toHaveAttribute('href', '/direct/!dm%3Aexample.org');
  expect(within(dm).getByText('1').closest('.unread-badge')).toBeInTheDocument();
  expect(dm).toHaveAccessibleDescription('nav.unreadMessages:1');

  visit('/direct/!dm%3Aexample.org', { roomId: room.room_id });
  navigated();
  await tick();
  expect(screen.queryByRole('treeitem', { name: 'Alice' })).not.toBeInTheDocument();
  expect(
    screen.getByRole('treeitem', { name: 'common.directMessages' }).querySelector('.unread-badge')
  ).toBeNull();

  visit('/rooms');
  navigated();
  await tick();
  expect(screen.getByRole('treeitem', { name: 'Alice' })).toBeInTheDocument();

  emit(sectionsUpdate([sectionView('direct', { rooms: [room.room_id] })], { badges: [] }), [
    { op: 'set', index: 0, value: withCounts({ ...incoming, unread: 0 }) },
  ]);
  await tick();

  expect(screen.queryByRole('treeitem', { name: 'Alice' })).not.toBeInTheDocument();
});

test('keeps the rail order when a room-list reset reorders spaces', async () => {
  const alpha = space('!alpha:example.org', 'Alpha');
  const beta = space('!beta:example.org', 'Beta');
  const { client: core, emit } = fixtureCore([alpha, beta]);
  await startRoomList(core);
  render(SidebarNav, { mobile: true });
  await tick();

  expect(railOrder(['Alpha', 'Beta'])).toEqual(['Alpha', 'Beta']);

  emit(null, [{ op: 'reset', values: [beta, alpha] }]);
  await tick();

  expect(railOrder(['Alpha', 'Beta'])).toEqual(['Alpha', 'Beta']);
});

test('a subspace pinned in the stored layout joins the rail beside its parent', async () => {
  const child = space('!child:example.org', 'Child');
  const parent = {
    ...space('!parent:example.org', 'Parent'),
    space_children: [
      { room_id: child.room_id, via: [], order: null, origin_server_ts: 1, suggested: false },
    ],
  };
  const core = {
    subscribeEvents: () => () => {},
    rpc: {
      timeline: {
        subscribeRoomList: () => Promise.resolve({ subscription: 1, rooms: [parent, child] }),
        unsubscribe: () => Promise.resolve(),
      },
    },
  } as unknown as CoreClient;
  await startRoomList(core);

  const first = render(SidebarNav, { mobile: true });
  await tick();
  expect(railOrder(['Child', 'Parent'])).toEqual(['Parent']);
  first.unmount();

  sidebarFixture.items = [{ kind: 'space', room_id: child.room_id }];
  render(SidebarNav, { mobile: true });
  await tick();
  expect(railOrder(['Child', 'Parent'])).toEqual(['Child', 'Parent']);
});

test('a muted direct chat marked unread by hand still reaches the navbar', async () => {
  const room: RoomListItemView = withCounts({
    ...space('!muted:example.org', 'Bo'),
    room_kind: 'text',
    is_direct: true,
    direct_targets: ['@bo:example.org'],
    group_members: [],
    marked_unread: true,
    notification: { room: 'mute', default: 'all' },
  });
  const { client: core, emit } = fixtureCore([room]);
  await startRoomList(core);
  emit(
    sectionsUpdate(
      [
        sectionView('direct', {
          rooms: [room.room_id],
          unread_rooms: [room.room_id],
          unread: { unread: 0, notifying: 0, highlight: 0, marked: true, partial: false },
        }),
      ],
      { badges: [badgeView(room.room_id, { marked: true })] }
    )
  );

  render(SidebarNav, { mobile: true });
  await tick();

  expect(screen.getByRole('treeitem', { name: 'Bo' })).toHaveAttribute(
    'href',
    '/direct/!muted%3Aexample.org'
  );
});

test('a muted room marked unread by hand still marks its section as unread', async () => {
  const room: RoomListItemView = withCounts({
    ...space('!muted-room:example.org', 'Ops'),
    room_kind: 'text',
    marked_unread: true,
    notification: { room: 'mute', default: 'all' },
  });
  const { client: core, emit } = fixtureCore([room]);
  await startRoomList(core);
  emit(
    sectionsUpdate([
      sectionView('unspaced', {
        rooms: [room.room_id],
        unread_rooms: [room.room_id],
        unread: { unread: 0, notifying: 0, highlight: 0, marked: true, partial: false },
      }),
    ])
  );

  render(SidebarNav, { mobile: true });
  await tick();

  const rooms = screen.getByRole('treeitem', { name: 'nav.unspaced' });
  expect(rooms.querySelector('.unread-badge-dot')).toBeInTheDocument();
});

test('a section totals its notifying rooms in green', async () => {
  setPreference('showUnreadCounts', true);
  onTestFinished(() => {
    setPreference('showUnreadCounts', false);
  });
  const room: RoomListItemView = withCounts({
    ...space('!loud:example.org', 'Loud'),
    room_kind: 'text',
    unread: 4,
    notifying: 4,
    notification: { room: 'all', default: 'all' },
  });
  const { client: core, emit } = fixtureCore([room]);
  await startRoomList(core);
  emit(
    sectionsUpdate([
      sectionView('unspaced', {
        rooms: [room.room_id],
        unread_rooms: [room.room_id],
        unread: { unread: 4, notifying: 4, highlight: 0, marked: false, partial: false },
      }),
    ])
  );

  render(SidebarNav, { mobile: true });
  await tick();

  const rooms = screen.getByRole('treeitem', { name: 'nav.unspaced' });
  expect(within(rooms).getByText('4').closest('.unread-badge')).toHaveClass(
    'unread-badge-highlight'
  );
});
