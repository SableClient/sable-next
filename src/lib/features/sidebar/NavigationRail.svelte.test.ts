import type { RoomPermissionsView } from '#src/generated/protocol';
// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick, type ComponentProps } from 'svelte';
import type { Window as HappyDOMWindow } from 'happy-dom';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

const listed = vi.hoisted((): RoomListItemView[] => []);
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { visit } from '#lib/test-support/app-state.js';
import { goto, navigated } from '#lib/test-support/app-navigation.js';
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
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  roomPathParam: (room: RoomListItemView) => encodeURIComponent(room.room_id),
  findRoomByPathId: (rooms: RoomListItemView[], pathId: string) =>
    rooms.find((room) => room.room_id === pathId || room.canonical_alias === pathId),
  useRoomList: () => ({
    rooms: listed,
    quietRoomIds: new Set(),
    section: () => undefined,
    byId: (roomId: string) => listed.find((room) => room.room_id === roomId),
  }),
}));
vi.mock('#lib/core/context.js');
vi.mock('#lib/ui/MediaImage.svelte', () => import('./MediaImageProbe.test.svelte'));

import { core } from '#lib/core/__mocks__/context.js';
import type { SidebarFolder } from '#lib/spaces/sidebar-layout.js';

core.rpc.members.permissions.mockResolvedValue({
  can_manage_children: false,
} as RoomPermissionsView);

import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

import NavigationRail from './NavigationRail.svelte';
import { LONG_PRESS_MS } from '#lib/ui/long-press.svelte.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';
import { setBridgedSpace } from '#lib/rooms/bridged-spaces.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { roomUnread } from '#lib/rooms/unread.js';
import { switchSpace } from './rail-destinations.js';
import { saveSpacePath, savedSpacePaths, spaceNavigationHref } from './space-paths.js';
import { findOrJoinState } from '#lib/ui/find-or-join-state.svelte.js';
import { reads as mediaImageReads } from './media-image-reads.test-support.js';

beforeEach(() => {
  visit('/home');
});

afterEach(() => {
  localStorage.clear();
  listed.length = 0;
  goto.mockClear();
  setPreference('showHome', false);
  setPreference('showSearch', true);
});

type RailProps = Omit<ComponentProps<typeof NavigationRail>, 'unreadFor'>;

function renderRail(props: RailProps) {
  return render(NavigationRail, { unreadFor: roomUnread, ...props }, { wrapper: TooltipProvider });
}
const user = userEvent.setup();
const tab = (name: string) => screen.getByRole('treeitem', { name });
const linkTo = (href: string) =>
  screen.queryAllByRole('treeitem').find((link) => link.getAttribute('href') === href) ?? null;
const spaceOrder = () =>
  [...document.querySelectorAll('.rail-slot a')].map((link) => link.getAttribute('aria-label'));

async function openMenu(target: Element): Promise<HTMLElement[]> {
  await user.pointer({ keys: '[MouseRight]', target });
  await vi.waitFor(() => {
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(0);
  });
  return screen.getAllByRole('menuitem');
}

const labels = (items: HTMLElement[]) => items.map((item) => item.textContent.trim());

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

test('badges unread direct chats', async () => {
  renderRail({
    spaces: [],
    directUnread: { unread: 3, highlight: 3 },
    mobile: true,
  });
  await tick();

  expect(within(tab('common.directMessages')).getByText('3').closest('.unread-badge')).toHaveClass(
    'unread-badge-count'
  );
  expect(tab('common.directMessages')).toHaveAccessibleDescription('nav.unreadMentions:3');
});

test('badges the unspaced section', async () => {
  renderRail({
    spaces: [],
    unspacedUnread: { unread: 4, highlight: 2 },
    mobile: true,
  });
  await tick();

  expect(within(tab('nav.unspaced')).getByText('2').closest('.unread-badge')).toHaveClass(
    'unread-badge-count'
  );
});

test('home is absent until the preference asks for it', async () => {
  renderRail({ spaces: [], mobile: true });
  await tick();

  expect(linkTo('/home')).toBeNull();
  expect(linkTo('/rooms')).not.toBeNull();

  setPreference('showHome', true);
  await tick();

  expect(linkTo('/home')).not.toBeNull();
});

test('home carries no badge, the unspaced section does', async () => {
  setPreference('showHome', true);
  renderRail({
    spaces: [],
    homeUnread: { unread: 9, highlight: 5 },
    unspacedUnread: { unread: 4, highlight: 2 },
    mobile: true,
  });
  await tick();

  expect(tab('nav.home').querySelector('.unread-badge')).toBeNull();
  expect(within(tab('nav.unspaced')).getByText('2')).toBeInTheDocument();
});

test('search leaves the rail when the preference is off', async () => {
  renderRail({ spaces: [], mobile: true });
  await tick();

  expect(tab('common.searchMessages')).toHaveAttribute('href', '/search');

  setPreference('showSearch', false);
  await tick();

  expect(screen.queryByRole('treeitem', { name: 'common.searchMessages' })).not.toBeInTheDocument();
});

test('uses a dot for ordinary unread messages outside spaces', async () => {
  renderRail({ spaces: [], unspacedUnread: { unread: 2, highlight: 0 }, mobile: true });
  await tick();

  expect(tab('nav.unspaced').querySelector('.unread-badge-dot')).toBeInTheDocument();
  expect(tab('nav.unspaced').querySelector('.unread-badge-count')).not.toBeInTheDocument();
  expect(tab('nav.unspaced')).toHaveAccessibleDescription('nav.unreadMessages:2');
});

test('shows unread direct rooms as individual avatars', async () => {
  const directRoom = withCounts({
    room_id: '!dm:example.org',
    canonical_alias: null,
    name: 'Alice',
    topic: null,
    topic_html: null,
    topic_preview: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [],
    group_members: [],
    join_rule: 'invite' as const,
    tags: [],
    state: 'joined' as const,
    encrypted: null,
    is_tombstoned: false,
    call_participants: [],
    screen_sharers: [],
    room_kind: 'text',
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    can_manage_children: false,
    space_children: [],
    bridge: null,
    media_previews: null,
    unread: 2,
    notifying: 2,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
  });
  renderRail({ spaces: [], directRooms: [directRoom], mobile: true });
  await tick();

  const directLink = tab('Alice');
  expect(directLink).toHaveAttribute('href', '/direct/!dm%3Aexample.org');
  expect(directLink.querySelector('.space-initial')).toHaveTextContent('A');
  expect(within(directLink).getByText('2').closest('.unread-badge')).toHaveClass(
    'unread-badge-count'
  );
  expect(directLink.querySelector('.unread-badge-dot')).not.toBeInTheDocument();

  const group = {
    ...directRoom,
    room_id: '!trip:example.org',
    name: 'Trip',
    group_members: [
      { user_id: '@bob:example.org', name: 'Bob', avatar_url: null },
      { user_id: '@carol:example.org', name: 'Carol', avatar_url: null },
    ],
  };
  renderRail({ spaces: [], directRooms: [group], mobile: true });
  await tick();
  const people = Array.from(tab('Trip').querySelectorAll('.group-avatar .avatar-root'));
  expect(people.map((person) => person.textContent.trim())).toEqual(['B', 'C']);
});

test('badges a space with its mentions and dots one with only unread messages', async () => {
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    spaceUnread: new Map([
      ['!a:example.org', { unread: 7, highlight: 3 }],
      ['!b:example.org', { unread: 4, highlight: 0 }],
    ]),
    mobile: true,
  });
  await tick();

  expect(within(tab('Alpha')).getByText('3').closest('.unread-badge')).toHaveClass(
    'unread-badge-count'
  );
  expect(tab('Beta').querySelector('.unread-badge-count')).not.toBeInTheDocument();
  expect(tab('Beta').querySelector('.unread-badge-dot')).toBeInTheDocument();
  expect(tab('Beta')).toHaveAccessibleDescription('nav.unreadMessages:4');
  expect(tab('nav.unspaced')).toHaveAccessibleDescription('');
});

test('a space where someone is in voice says so, and one with your call keeps its own mark', async () => {
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    voiceSpaces: new Set(['!a:example.org', '!b:example.org']),
    callSpaces: new Set(['!b:example.org']),
    mobile: true,
  });
  await tick();

  expect(tab('Alpha').querySelector('.call-mark.others')).toBeInTheDocument();
  expect(tab('Alpha')).toHaveAccessibleDescription('nav.voiceActive');
  expect(tab('Beta').querySelector('.call-mark.others')).not.toBeInTheDocument();
  expect(tab('Beta').querySelector('.call-mark')).toBeInTheDocument();
});

test('a space badge follows unread changes without re-running its avatar', async () => {
  const alpha = { ...space('!a:example.org', 'Alpha'), avatar_url: 'mxc://example.org/alpha' };
  const { rerender } = renderRail({
    spaces: [alpha],
    spaceUnread: new Map([['!a:example.org', { unread: 1, highlight: 0 }]]),
    mobile: true,
  });
  await tick();
  const reads = mediaImageReads.count;

  await rerender({
    spaces: [alpha],
    spaceUnread: new Map([['!a:example.org', { unread: 2, highlight: 1 }]]),
    mobile: true,
  });
  await tick();

  expect(within(tab('Alpha')).getByText('1').closest('.unread-badge')).toHaveClass(
    'unread-badge-count'
  );
  expect(mediaImageReads.count).toBe(reads);
});

test('outlines every tab but a space avatar', async () => {
  renderRail({ spaces: [space('!a:example.org', 'Alpha')], mobile: true });
  await tick();

  expect(tab('nav.unspaced')).toHaveClass('nav-tab-outlined');
  expect(tab('Alpha')).not.toHaveClass('nav-tab-outlined');
});

test('opens a space on its lobby when there is nothing to restore', () => {
  expect(
    spaceNavigationHref(
      '/space/!space%3Aexample.org',
      undefined,
      '/space/!space%3Aexample.org/lobby'
    )
  ).toBe('/space/!space%3Aexample.org/lobby');
  expect(
    spaceNavigationHref(
      '/space/!space%3Aexample.org',
      '/home/!room%3Aexample.org',
      '/space/!space%3Aexample.org/lobby'
    )
  ).toBe('/space/!space%3Aexample.org/lobby');
});

test('separates the spaces from the tabs above them, only when there are any', async () => {
  const empty = renderRail({ spaces: [], mobile: true });
  await tick();
  expect(document.querySelector('.rail-separator')).toBeNull();
  empty.unmount();

  renderRail({ spaces: [space()], mobile: true });
  await tick();
  expect(document.querySelector('.rail-separator')).not.toBeNull();
});

test('marks a whole section read from the tab that badges it', async () => {
  const marked: string[] = [];
  renderRail({
    spaces: [],
    directUnread: { unread: 2, highlight: 0 },
    onMarkSectionRead: (section: string) => marked.push(section),
    mobile: true,
  });
  await tick();

  await openMenu(tab('common.directMessages'));
  await user.click(screen.getByRole('menuitem', { name: 'common.markAsRead' }));

  expect(marked).toEqual(['direct']);
});

test('marks the rooms outside spaces read from their tab', async () => {
  const marked: string[] = [];
  renderRail({
    spaces: [],
    unspacedUnread: { unread: 2, highlight: 0 },
    onMarkSectionRead: (section: string) => marked.push(section),
    mobile: true,
  });
  await tick();

  await openMenu(tab('nav.unspaced'));
  await user.click(screen.getByRole('menuitem', { name: 'common.markAsRead' }));

  expect(marked).toEqual(['unspaced']);
});

test('restores a space to its last desktop route', () => {
  expect(
    spaceNavigationHref(
      '/space/!space%3Aexample.org',
      '/space/!space%3Aexample.org/!room%3Aexample.org?event=%24event',
      '/space/!space%3Aexample.org/lobby'
    )
  ).toBe('/space/!space%3Aexample.org/!room%3Aexample.org?event=%24event');
  expect(
    spaceNavigationHref(
      '/space/!space%3Aexample.org',
      '/home/!room%3Aexample.org',
      '/space/!space%3Aexample.org/lobby'
    )
  ).toBe('/space/!space%3Aexample.org/lobby');
});

test('records the active desktop space route without its event anchor', async () => {
  renderRail({ spaces: [space()] });
  await tick();

  visit('/space/!space%3Aexample.org/!room%3Aexample.org?event=%24event&via=example.org#reply');
  navigated();

  expect(savedSpacePaths()).toEqual({
    '!space:example.org': '/space/!space%3Aexample.org/!room%3Aexample.org?via=example.org#reply',
  });
});

test.each(['lobby', '!room%3Aexample.org'])(
  'reopening a space after search returns to its previous %s view',
  async (view) => {
    const rail = renderRail({ spaces: [space()] });
    await tick();

    const previous = `/space/!space%3Aexample.org/${view}`;
    visit(previous);
    navigated();
    await tick();

    visit('/search?q=hello&space=!space%3Aexample.org');
    navigated();
    await tick();

    visit('/rooms');
    navigated();
    await tick();
    expect(tab('Space')).toHaveAttribute('href', previous);

    rail.unmount();
    renderRail({ spaces: [space()] });
    await tick();
    expect(tab('Space')).toHaveAttribute('href', previous);
  }
);

test('opens the lobby when a search route was saved by an older client', async () => {
  localStorage.setItem(
    'sable-space-paths',
    JSON.stringify({ '!space:example.org': '/search?q=hello&space=!space%3Aexample.org' })
  );
  renderRail({ spaces: [space()] });
  await tick();

  expect(tab('Space')).toHaveAttribute('href', '/space/!space%3Aexample.org/lobby');
});

function onPhone(): void {
  const happyDOM = (window as unknown as HappyDOMWindow).happyDOM;
  const size = { width: window.innerWidth, height: window.innerHeight };
  happyDOM.setViewport({ width: 390, height: 844 });
  onTestFinished(() => {
    happyDOM.setViewport(size);
  });
}

const spaceRoom = '/space/!space%3Aexample.org/!room%3Aexample.org';

function rememberSpaceRoom(): void {
  listed.push(space('!room:example.org', 'Room'));
  localStorage.setItem('sable-space-paths', JSON.stringify({ '!space:example.org': spaceRoom }));
}

test('opens the last room of a space behind the open drawer on mobile', async () => {
  onPhone();
  rememberSpaceRoom();
  renderRail({ spaces: [space()], mobile: true });
  await tick();

  expect(tab('Space')).toHaveAttribute('href', spaceRoom);
  await user.click(tab('Space'));

  expect(goto).toHaveBeenCalledWith(spaceRoom, { replace: false, state: { mobileDrawer: 'open' } });
});

test('replaces the room behind the drawer when switching tabs from a room on mobile', async () => {
  onPhone();
  rememberSpaceRoom();
  visit('/rooms/!other%3Aexample.org', { roomId: '!other:example.org' });
  renderRail({ spaces: [space()], mobile: true });
  await tick();

  await user.click(tab('Space'));

  expect(goto).toHaveBeenCalledWith(spaceRoom, { replace: true, state: { mobileDrawer: 'open' } });
});

test('a double tap on a space closes the drawer onto its last room on mobile', async () => {
  onPhone();
  rememberSpaceRoom();
  visit(spaceRoom, { spaceId: '!space:example.org', roomId: '!room:example.org' });
  renderRail({ spaces: [space()], mobile: true });
  await tick();

  await user.dblClick(tab('Space'));

  expect(vi.mocked(goto).mock.calls.at(-1)?.[1]?.state).toMatchObject({ mobileDrawer: 'closed' });
});

test('does not navigate again when the remembered room is already behind the drawer', async () => {
  onPhone();
  rememberSpaceRoom();
  visit(spaceRoom, { spaceId: '!space:example.org', roomId: '!room:example.org' });
  renderRail({ spaces: [space()], mobile: true });
  await tick();

  await user.click(tab('Space'));

  expect(goto).not.toHaveBeenCalled();
});

test('leaves modified clicks on a remembered room to the browser on mobile', async () => {
  rememberSpaceRoom();
  renderRail({ spaces: [space()], mobile: true });
  await tick();
  const link = tab('Space');
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });

  link.dispatchEvent(click);

  expect(click.defaultPrevented).toBe(false);
  expect(goto).not.toHaveBeenCalled();
});

test('opens a space root on mobile when its remembered room was left', async () => {
  listed.push({ ...space('!room:example.org', 'Room'), state: 'left' });
  localStorage.setItem('sable-space-paths', JSON.stringify({ '!space:example.org': spaceRoom }));
  renderRail({ spaces: [space()], mobile: true });
  await tick();

  expect(tab('Space')).toHaveAttribute('href', '/space/!space%3Aexample.org');
});

test.each(['lobby', 'create-room'])(
  'opens a space root on mobile when its saved route is the %s page',
  async (view) => {
    localStorage.setItem(
      'sable-space-paths',
      JSON.stringify({ '!space:example.org': `/space/!space%3Aexample.org/${view}` })
    );
    renderRail({ spaces: [space()], mobile: true });
    await tick();

    expect(tab('Space')).toHaveAttribute('href', '/space/!space%3Aexample.org');
  }
);

test('records only room routes on mobile', async () => {
  renderRail({ spaces: [space()], mobile: true });
  await tick();

  visit('/space/!space%3Aexample.org/!room%3Aexample.org', {
    spaceId: '!space:example.org',
    roomId: '!room:example.org',
  });
  navigated();
  visit('/space/!space%3Aexample.org', { spaceId: '!space:example.org' });
  navigated();

  expect(savedSpacePaths()).toEqual({
    '!space:example.org': '/space/!space%3Aexample.org/!room%3Aexample.org',
  });
});

test('orders spaces by the stored layout and appends unplaced ones', async () => {
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    layout: [{ kind: 'space', room_id: '!b:example.org' }],
    mobile: true,
  });
  await tick();

  expect(spaceOrder()).toEqual(['Beta', 'Alpha']);
});

test('shows a collapsed folder as one tab, with the names of the spaces inside', async () => {
  const toggled: string[] = [];
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    layout: [
      {
        kind: 'folder',
        id: 'f',
        name: null,
        icon: null,
        content: ['!a:example.org', '!b:example.org'],
      },
    ],
    spaceUnread: new Map([['!b:example.org', { unread: 3, highlight: 0 }]]),
    openFolders: new Set<string>(),
    onToggleFolder: (folderId: string) => toggled.push(folderId),
    mobile: true,
  });
  await tick();

  const folder = screen.getByRole('treeitem', { name: 'nav.folderExpand:Alpha, Beta' });
  expect(folder).toHaveAttribute('aria-expanded', 'false');
  expect(folder.querySelectorAll('.folder-tile')).toHaveLength(2);
  expect(folder.querySelector('.unread-badge-dot')).toBeInTheDocument();
  expect(folder).toHaveAccessibleDescription('nav.unreadMessages:3');
  expect(screen.queryByRole('treeitem', { name: 'Alpha' })).not.toBeInTheDocument();

  await user.click(folder);
  expect(toggled).toEqual(['f']);
});

test('shows the spaces of an open folder, and a way to shut it', async () => {
  const toggled: string[] = [];
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    layout: [
      {
        kind: 'folder',
        id: 'f',
        name: 'Work',
        icon: null,
        content: ['!a:example.org', '!b:example.org'],
      },
    ],
    openFolders: new Set(['f']),
    onToggleFolder: (folderId: string) => toggled.push(folderId),
    mobile: true,
  });
  await tick();

  expect(screen.queryByRole('treeitem', { name: /^nav\.folderExpand/ })).not.toBeInTheDocument();
  expect(spaceOrder()).toEqual(['Alpha', 'Beta']);

  const collapse = screen.getByRole('treeitem', { name: 'nav.folderCollapse:Work' });
  expect(collapse).toHaveAttribute('aria-expanded', 'true');
  expect(collapse).not.toHaveClass('selection-open');
  await user.click(collapse);
  expect(toggled).toEqual(['f']);
});

test('marks every space in a folder as read even when no badge is shown', async () => {
  const marked: string[] = [];
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    layout: [
      {
        kind: 'folder',
        id: 'f',
        name: null,
        icon: null,
        content: ['!a:example.org', '!b:example.org'],
      },
    ],
    onMarkFolderRead: (folder: SidebarFolder) => marked.push(...folder.content),
    mobile: true,
  });
  await tick();

  await openMenu(screen.getByRole('treeitem', { name: 'nav.folderExpand:Alpha, Beta' }));
  await user.click(screen.getByRole('menuitem', { name: 'common.markAsRead' }));

  expect(marked).toEqual(['!a:example.org', '!b:example.org']);
});

test('a space that left the room list drops out of its folder', async () => {
  renderRail({
    spaces: [space('!a:example.org', 'Alpha')],
    layout: [
      {
        kind: 'folder',
        id: 'f',
        name: null,
        icon: null,
        content: ['!a:example.org', '!gone:example.org'],
      },
    ],
    openFolders: new Set(['f']),
    mobile: true,
  });
  await tick();

  expect(spaceOrder()).toEqual(['Alpha']);
});

test('offers a way out of a folder holding a single space', async () => {
  const removed: [string, string][] = [];
  renderRail({
    spaces: [space('!a:example.org', 'Alpha')],
    layout: [{ kind: 'folder', id: 'f', name: null, icon: null, content: ['!a:example.org'] }],
    openFolders: new Set(['f']),
    onRemoveFromFolder: (roomId: string, folderId: string) => removed.push([roomId, folderId]),
    mobile: true,
  });
  await tick();

  await openMenu(tab('Alpha'));
  await user.click(screen.getByRole('menuitem', { name: 'nav.folderRemoveSpace' }));

  expect(removed).toEqual([['!a:example.org', 'f']]);
});

test('the mobile rail does not arm dragging', async () => {
  renderRail({ spaces: [space('!a:example.org', 'Alpha')], mobile: true });
  await tick();

  expect(tab('Alpha').closest('.rail-slot')).not.toHaveAttribute('draggable');
});

test('a folder whose spaces are all unresolved renders nothing', async () => {
  renderRail({
    spaces: [space('!a:example.org', 'Alpha')],
    layout: [
      { kind: 'folder', id: 'f', name: null, icon: null, content: ['!gone:example.org'] },
      { kind: 'space', room_id: '!a:example.org' },
    ],
    mobile: true,
  });
  await tick();

  expect(screen.queryByRole('treeitem', { name: /^nav\.folderExpand/ })).not.toBeInTheDocument();
  expect(spaceOrder()).toEqual(['Alpha']);
});

test('right-clicking a top-level space opens its options menu', async () => {
  renderRail({ spaces: [space('!a:example.org', 'Alpha')] });
  await tick();

  const items = labels(await openMenu(tab('Alpha')));
  expect(items).toContain('common.markAsRead');
  expect(items).not.toContain('settings.showUnreadCounts');
});

test.each([
  ['a pinned subspace', true],
  ['a top-level space', false],
])('%s offers unpinning from its options menu only when pinned', async (_, pinned) => {
  const onUnpin = vi.fn();
  renderRail({
    spaces: [space('!a:example.org', 'Alpha')],
    pinnedSpaceIds: new Set(pinned ? ['!a:example.org'] : []),
    onUnpin,
  });
  await tick();

  await openMenu(tab('Alpha'));
  const unpin = screen.queryByRole('menuitem', { name: /nav\.unpinFromSidebar/ });
  expect(unpin !== null).toBe(pinned);
  if (unpin) await user.click(unpin);
  await vi.waitFor(() => {
    expect(onUnpin).toHaveBeenCalledTimes(pinned ? 1 : 0);
  });
  if (pinned) expect(onUnpin).toHaveBeenCalledWith('!a:example.org');
});

test('long-pressing a top-level space opens its options menu', async () => {
  vi.useFakeTimers();
  const touch = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  renderRail({ spaces: [space('!a:example.org', 'Alpha')], mobile: true });

  const target = tab('Alpha');
  await touch.pointer({ keys: '[TouchA>]', target, coords: { clientX: 8, clientY: 8 } });
  vi.advanceTimersByTime(LONG_PRESS_MS);
  await touch.pointer({ keys: '[/TouchA]', target });
  vi.advanceTimersByTime(500);
  vi.useRealTimers();

  await vi.waitFor(() => {
    expect(labels(screen.getAllByRole('menuitem'))).toContain('common.markAsRead');
  });
});

test('restores the direct tab to its last desktop chat', () => {
  expect(spaceNavigationHref('/direct', '/direct/!dm%3Aexample.org', '/direct')).toBe(
    '/direct/!dm%3Aexample.org'
  );
  expect(spaceNavigationHref('/direct', '/home/!room%3Aexample.org', '/direct')).toBe('/direct');
});

test('restores the direct tab to its last chat on mobile', async () => {
  listed.push(space('!dm:example.org', 'DM'));
  localStorage.setItem(
    'sable-space-paths',
    JSON.stringify({ direct: '/direct/!dm%3Aexample.org' })
  );
  renderRail({ spaces: [], mobile: true });
  await tick();

  expect(tab('common.directMessages')).toHaveAttribute('href', '/direct/!dm%3Aexample.org');
});

test('records the active desktop direct chat', async () => {
  renderRail({ spaces: [] });
  await tick();

  visit('/direct/!dm%3Aexample.org?event=%24event');
  navigated();

  expect(savedSpacePaths()).toEqual({ direct: '/direct/!dm%3Aexample.org' });
});

test('restores the home and rooms tabs to their last desktop room', async () => {
  localStorage.setItem(
    'sable-space-paths',
    JSON.stringify({ home: '/home/!a%3Aexample.org', rooms: '/rooms/!b%3Aexample.org' })
  );
  setPreference('showHome', true);
  renderRail({ spaces: [] });
  await tick();

  expect(tab('nav.home')).toHaveAttribute('href', '/home/!a%3Aexample.org');
  expect(tab('nav.unspaced')).toHaveAttribute('href', '/rooms/!b%3Aexample.org');
});

test('the home tab leads to its landing page from inside the home section', async () => {
  localStorage.setItem(
    'sable-space-paths',
    JSON.stringify({ home: '/home/!a%3Aexample.org', rooms: '/rooms/!b%3Aexample.org' })
  );
  setPreference('showHome', true);
  visit('/home/!a%3Aexample.org');
  renderRail({ spaces: [] });
  await tick();

  expect(tab('nav.home')).toHaveAttribute('href', '/home');
  expect(tab('nav.unspaced')).toHaveAttribute('href', '/rooms/!b%3Aexample.org');
});

test('records the active desktop home and rooms routes', async () => {
  renderRail({ spaces: [] });
  await tick();

  visit('/home/!a%3Aexample.org');
  navigated();
  visit('/rooms/!b%3Aexample.org');
  navigated();

  expect(savedSpacePaths()).toEqual({
    home: '/home/!a%3Aexample.org',
    rooms: '/rooms/!b%3Aexample.org',
  });
});

test('a space opened through the rooms tab does not become the rooms tab target', async () => {
  renderRail({ spaces: [] });
  await tick();

  visit('/rooms/!space%3Aexample.org?via=example.org');
  navigated();
  visit('/space/!space%3Aexample.org/lobby', { spaceId: '!space:example.org' });
  navigated();
  visit('/rooms');
  navigated();

  expect(tab('nav.unspaced')).toHaveAttribute('href', '/rooms');
  expect(savedSpacePaths().rooms).toBe('/rooms');
});

test('a space opened through the rooms tab on mobile does not become the rooms tab target', async () => {
  listed.push(space('!space:example.org'));
  renderRail({ spaces: [], mobile: true });
  await tick();

  visit('/rooms/!space%3Aexample.org', { roomId: '!space:example.org' });
  navigated();
  visit('/space/!space%3Aexample.org/lobby', { spaceId: '!space:example.org' });
  navigated();
  await tick();

  expect(tab('nav.unspaced')).toHaveAttribute('href', '/rooms');
  expect(savedSpacePaths().rooms).toBe('/rooms');
});

test('a space joined by address does not become the rooms tab target', async () => {
  listed.push({ ...space('!space:example.org'), canonical_alias: '#space:example.org' });
  renderRail({ spaces: [] });
  await tick();

  visit('/rooms/!space%3Aexample.org');
  navigated();
  visit('/space/%23space%3Aexample.org/lobby', { spaceId: '#space:example.org' });
  navigated();
  listed.length = 0;
  await tick();

  expect(tab('nav.unspaced')).toHaveAttribute('href', '/rooms');
  expect(savedSpacePaths().rooms).toBe('/rooms');
});

test('offers find or join from the add button', async () => {
  const visited: string[] = [];
  renderRail({
    spaces: [],
    mobile: true,
    onNavigate: (href: string) => visited.push(href),
  });
  await tick();

  await user.click(screen.getByRole('treeitem', { name: 'nav.add' }));

  await vi.waitFor(() => {
    expect(labels(screen.getAllByRole('menuitem'))).toEqual([
      'common.createRoom',
      'common.createSpace',
      'nav.findOrJoin',
      'nav.explore',
    ]);
  });

  await user.click(screen.getByRole('menuitem', { name: 'nav.findOrJoin' }));

  expect(visited).toEqual([]);
  expect(findOrJoinState.open).toBe(true);
  findOrJoinState.open = false;
});

test('the rail is a navigation landmark holding one tree with a single tab stop', async () => {
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    layout: [],
    mobile: true,
  });
  await tick();

  const navigation = screen.getByRole('navigation', { name: 'nav.navigation' });
  const tree = within(navigation).getByRole('tree', { name: 'nav.navigation' });
  const stops = within(tree)
    .getAllByRole('treeitem')
    .filter((item) => item.tabIndex === 0);
  expect(stops).toHaveLength(1);
});

test('arrows walk the rail and an open folder nests its spaces one level down', async () => {
  const toggled: string[] = [];
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    layout: [
      {
        kind: 'folder',
        id: 'f',
        name: 'Work',
        icon: null,
        content: ['!a:example.org', '!b:example.org'],
      },
    ],
    openFolders: new Set(['f']),
    onToggleFolder: (folderId: string) => toggled.push(folderId),
    mobile: true,
  });
  await tick();

  expect(tab('Alpha')).toHaveAttribute('aria-level', '2');
  expect(screen.getAllByRole('group')).toHaveLength(1);
  const collapse = screen.getByRole('treeitem', { name: 'nav.folderCollapse:Work' });
  collapse.focus();
  await user.keyboard('{ArrowDown}');
  expect(tab('Alpha')).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(collapse).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(toggled).toEqual(['f']);
});

test('a space marked as bridged carries the network of its rooms', async () => {
  const bridged = {
    ...space('!a:example.org', 'Alpha'),
    space_children: [
      {
        room_id: '!child:example.org',
        via: [],
        order: null,
        origin_server_ts: 0,
        suggested: false,
        private: false,
      },
    ],
  };
  listed.push({
    ...space('!child:example.org', 'Child'),
    room_kind: null,
    bridge: { network: 'Discord', avatar_url: 'mxc://example.org/discord' },
  });
  setBridgedSpace('!a:example.org', true);
  onTestFinished(() => {
    setBridgedSpace('!a:example.org', false);
  });
  renderRail({ spaces: [bridged, space('!b:example.org', 'Beta')] });
  await tick();

  expect(within(tab('Alpha')).getByRole('img', { name: 'nav.bridgedFrom:Discord' })).toBeVisible();
  expect(within(tab('Beta')).queryByRole('img', { name: /bridgedFrom/ })).toBeNull();
});

function stepTo(offset: 1 | -1): string | null {
  goto.mockClear();
  switchSpace(offset);
  return goto.mock.calls[0]?.[0] ?? null;
}

test('the desktop rail steps from Home through the tabs to each space, folders included', async () => {
  setPreference('showHome', true);
  saveSpacePath('!b:example.org', '/space/!b%3Aexample.org/!room%3Aexample.org');
  const props = {
    spaces: [
      space('!a:example.org', 'Alpha'),
      space('!b:example.org', 'Beta'),
      space('!c:example.org', 'Gamma'),
    ],
    directRooms: [
      { ...space('!dm:example.org', 'Dee'), room_kind: null, is_direct: true },
    ] satisfies RoomListItemView[],
    layout: [
      { kind: 'space', room_id: '!c:example.org' },
      {
        kind: 'folder',
        id: 'f',
        name: null,
        icon: null,
        content: ['!a:example.org', '!b:example.org'],
      },
    ] satisfies RailProps['layout'],
    openFolders: new Set<string>(),
  };
  const rail = renderRail({ ...props, pathname: '/home' });
  await tick();

  const steps: Array<[string, string | null, string | null]> = [];
  for (const pathname of [
    '/home',
    '/rooms',
    '/direct',
    '/space/!c%3Aexample.org/lobby',
    '/space/!a%3Aexample.org/lobby',
    '/space/!b%3Aexample.org/!room%3Aexample.org',
  ]) {
    await rail.rerender({ ...props, pathname });
    steps.push([pathname, stepTo(-1), stepTo(1)]);
  }

  expect(steps).toEqual([
    ['/home', '/space/!b%3Aexample.org/!room%3Aexample.org', '/rooms'],
    ['/rooms', '/home', '/direct'],
    ['/direct', '/rooms', '/space/!c%3Aexample.org/lobby'],
    ['/space/!c%3Aexample.org/lobby', '/direct', '/space/!a%3Aexample.org/lobby'],
    [
      '/space/!a%3Aexample.org/lobby',
      '/space/!c%3Aexample.org/lobby',
      '/space/!b%3Aexample.org/!room%3Aexample.org',
    ],
    ['/space/!b%3Aexample.org/!room%3Aexample.org', '/space/!a%3Aexample.org/lobby', '/home'],
  ]);
});

test('switching space from a page outside the rail starts at either end', async () => {
  renderRail({ spaces: [space('!a:example.org', 'Alpha')], pathname: '/settings' });
  await tick();

  expect(stepTo(1)).toBe('/rooms');
  expect(stepTo(-1)).toBe('/space/!a%3Aexample.org/lobby');
});

test('the mobile rail offers no spaces to switch between', async () => {
  renderRail({ spaces: [space('!a:example.org', 'Alpha')], pathname: '/rooms', mobile: true });
  await tick();

  expect(stepTo(1)).toBeNull();
});

test('switching space from a room pushes history like clicking a desktop rail tab', async () => {
  visit('/space/!a%3Aexample.org/!room%3Aexample.org');
  renderRail({
    spaces: [space('!a:example.org', 'Alpha'), space('!b:example.org', 'Beta')],
    pathname: '/space/!a%3Aexample.org/!room%3Aexample.org',
  });
  await tick();
  goto.mockClear();

  switchSpace(1);

  expect(goto.mock.calls).toEqual([['/space/!b%3Aexample.org/lobby']]);
});
