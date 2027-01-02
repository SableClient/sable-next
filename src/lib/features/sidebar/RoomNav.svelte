<script lang="ts">
  import { tick, untrack, type Component } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { RoomListItemView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { roomSectionPath } from '#lib/rooms/permalink.js';
  import { HOME_SECTION } from '#lib/rooms/last-room.js';
  import type { SortKey } from '#lib/rooms/space-sorts.svelte.js';
  import {
    findRoomByPathId,
    roomPathParam,
    roomPathParamFromId,
    useRoomList,
  } from '#lib/rooms/room-list.svelte.js';
  import ChatsIcon from 'phosphor-svelte/lib/ChatsIcon';
  import HashIcon from 'phosphor-svelte/lib/HashIcon';
  import HouseIcon from 'phosphor-svelte/lib/HouseIcon';
  import SquaresFourIcon from 'phosphor-svelte/lib/SquaresFourIcon';
  import { isDeclining } from '#lib/rooms/invites.svelte.js';
  import { dismissedInvites } from '#lib/rooms/dismissed-invites.svelte.js';
  import { hasUnread } from '#lib/rooms/unread.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import RoomIcon from '#lib/ui/primitives/RoomIcon.svelte';
  import { rovingFocus } from '#lib/ui/roving-focus.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { isBridgedSpace } from '#lib/rooms/bridged-spaces.svelte.js';
  import { SpaceBridgeBadges } from '#lib/rooms/space-bridge-badges.svelte.js';
  import { roomIconOverride } from '#lib/rooms/room-appearance.svelte.js';
  import { goToPage } from '#lib/features/room/room-navigation.js';
  import SpaceEvents from '#lib/features/calendar/SpaceEvents.svelte';
  import type { CallVoiceState } from '#lib/features/call/call-session.svelte.js';
  import CategoryCaret from './CategoryCaret.svelte';
  import ReplacedRooms from './ReplacedRooms.svelte';
  import RoomInvites from './RoomInvites.svelte';
  import JoinRequestsCard from '#lib/features/room/members/JoinRequestsCard.svelte';
  import RoomNavActions from './RoomNavActions.svelte';
  import RoomListHeading from './RoomListHeading.svelte';
  import RoomListMenuItems from './RoomListMenuItems.svelte';
  import RoomListSortButton from './RoomListSortButton.svelte';
  import RoomNavHeader from './RoomNavHeader.svelte';
  import { claimedRoomIds, markRoomsRead } from '#lib/rooms/nav-rooms.js';
  import { sectionClosed, toggleSection } from './closed-sections.svelte.js';
  import { roomRow, type RoomNavRow } from './nav-rows.js';
  import { VirtualWindow } from '#lib/ui/virtual-window.svelte.js';
  import { publishVisibleRoomOrder } from './visible-rooms.svelte.js';
  import { navSectionKind, navSectionLabels, type NavSectionKind } from './nav-section.js';
  import {
    flattenSpaceTree,
    spaceTreeNodes,
    type SpaceTreeRoom,
    type SpaceTreeSpace,
  } from './space-tree.js';
  import { NavOverlays } from './nav-overlays.svelte.js';
  import RoomNavOverlays from './RoomNavOverlays.svelte';
  import RoomNavRoom from './RoomNavRoom.svelte';
  import RoomRow from './RoomRow.svelte';
  import RoomRowText from './RoomRowText.svelte';

  const ESTIMATED_ROW_HEIGHT = 36;
  const OVERSCAN_ROWS = 10;
  interface Props {
    pathname?: string;
    spaceId?: string;
    roomId?: string;
    onNavigate?: (href: string) => void;
    mobile?: boolean;
    width?: number;
    collapsed?: boolean;
    callRoomId?: string | null;
    callParticipants?: readonly string[];
    callVoiceStates?: ReadonlyMap<string, CallVoiceState>;
    onCallVolume?: (userId: string, volume: number) => void;
    pinnedSpaceIds?: ReadonlySet<string>;
    onTogglePin?: (roomId: string) => void;
  }

  let {
    pathname = page.url.pathname,
    spaceId = page.params.spaceId,
    roomId = page.params.roomId,
    onNavigate,
    mobile = false,
    width,
    collapsed = false,
    callRoomId = null,
    callParticipants = [],
    callVoiceStates = new Map(),
    onCallVolume,
    pinnedSpaceIds = new Set(),
    onTogglePin,
  }: Props = $props();

  const roomList = useRoomList();
  const core = useCoreClient();
  const overlays = new NavOverlays();

  let directSection = $derived(pathname.startsWith('/direct'));
  let unspacedSection = $derived(pathname.startsWith('/rooms'));

  let activeSpace = $derived(
    pathname.startsWith('/space') ? (findRoomByPathId(roomList.rooms, spaceId) ?? null) : null
  );

  let activeSpaceId = $derived(activeSpace?.room_id ?? null);
  let activeRoom = $derived(
    activeSpace ? (findRoomByPathId(roomList.rooms, roomId) ?? null) : null
  );
  let iconMode = $derived(roomIconOverride(activeSpaceId) ?? preferences.showRoomIcon);
  const spaceBadges = new SpaceBridgeBadges();
  spaceBadges.follow(core, () => activeSpaceId);
  let showBridgeBadges = $derived(
    preferences.showBridgeBadges && !isBridgedSpace(activeSpaceId) && !spaceBadges.hidden
  );

  function navigateTo(href: string): void {
    if (onNavigate) {
      onNavigate(href);
    } else {
      goToPage(href);
    }
  }

  function lobbyHref(room: RoomListItemView) {
    return resolve('/(app)/space/[spaceId]/lobby', {
      spaceId: roomPathParam(room, roomList.rooms),
    });
  }

  type RoomNavItem = SpaceTreeSpace | RoomNavRow;

  const roomListId = $props.id();
  const favouritesListId = `${roomListId}-favourites`;
  let roomsClosed = $derived(sectionClosed('rooms'));
  let favouritesClosed = $derived(sectionClosed('favourites'));

  const SECTION_ICONS: Record<NavSectionKind, Component> = {
    direct: ChatsIcon,
    unspaced: HashIcon,
    space: HouseIcon,
    home: HouseIcon,
  };

  let section = $derived(navSectionKind(pathname));
  let labels = $derived(navSectionLabels(section));
  let listLabel = $derived(i18n.t(labels.list));
  let listEmpty = $derived(i18n.t(labels.empty));
  let title = $derived.by(() => {
    if (section !== 'space') return i18n.t(labels.title);

    const space = findRoomByPathId(roomList.rooms, spaceId);

    return space?.name ?? i18n.t(labels.title);
  });
  let titleHref = $derived(
    section === 'home'
      ? resolve('/(app)/home')
      : section === 'unspaced'
        ? resolve('/(app)/rooms')
        : undefined
  );
  let TitleIcon = $derived(SECTION_ICONS[section]);
  let spacedRoomIds = $derived(claimedRoomIds(roomList.rooms));
  let sortKey = $derived<SortKey>(
    activeSpace ? 'spaceSort' : directSection ? 'directSort' : 'roomSort'
  );
  let favouriteView = $derived(activeSpaceId ?? section);
  let navSection = $derived(roomList.section(favouriteView));

  function listedRooms(roomIds: readonly string[] | undefined): RoomListItemView[] {
    return (roomIds ?? []).flatMap((roomId) => roomList.byId(roomId) ?? []);
  }

  function sectionRows(roomIds: readonly string[] | undefined, keyed: boolean): RoomNavRow[] {
    const listed = listedRooms(roomIds);
    if (activeSpaceId === null) return listed.map(roomRow);
    const spaceId = activeSpaceId;
    return listed.map((room): SpaceTreeRoom => ({
      kind: 'room',
      room,
      roomId: room.room_id,
      parentSpaceId: spaceId,
      depth: 0,
      key: keyed ? `${spaceId}/${room.room_id}` : room.room_id,
      threads: [],
    }));
  }

  let favourites = $derived(sectionRows(navSection?.favourites, false));
  let rooms = $derived(sectionRows(navSection?.rooms, true));
  let sectionRooms = $derived([...favourites, ...rooms]);
  let invites = $derived(
    listedRooms(navSection?.invites).filter(
      (room) => !isDeclining(room.room_id) && !dismissedInvites.has(room.room_id)
    )
  );
  $effect(() => {
    publishVisibleRoomOrder(
      sectionRooms.map((row) => row.roomId),
      section === 'home' ? HOME_SECTION : activeSpaceId
    );
  });
  let calendarRooms = $derived(listedRooms(navSection?.calendars));
  let subspaces = $derived(
    activeSpaceId === null
      ? []
      : spaceTreeNodes(navSection?.subspaces ?? [], activeSpaceId, (roomId) =>
          roomList.byId(roomId)
        )
  );
  let visibleSubspaces = $derived<RoomNavItem[]>(
    flattenSpaceTree(subspaces, {
      closed: sectionClosed,
      keep: stillShownRow,
    })
  );
  const rowWindow = new VirtualWindow(() => ({
    count: roomsClosed ? 0 : rooms.length,
    key: (index) => rooms[index].key,
    estimate: ESTIMATED_ROW_HEIGHT,
    overscan: OVERSCAN_ROWS,
  }));
  let windowedRooms = $derived(
    roomsClosed
      ? rooms.map((item, index) => ({ index, item }))
      : rowWindow.items.flatMap(({ index }) =>
          rooms[index] ? [{ index, item: rooms[index] }] : []
        )
  );
  let activeIndex = $derived(rooms.findIndex((item) => pathname === roomHref(item)));

  $effect(() => {
    void pathname;
    untrack(() => {
      if (activeIndex < 0) return;
      void tick().then(() => {
        rowWindow.scrollToIndex(activeIndex);
      });
    });
  });

  function focusEdge(move: 'start' | 'end', from: HTMLElement, distance: number): void {
    if (distance !== Infinity) return;
    const tree = from.closest<HTMLElement>('[role="tree"]');
    if (!tree) return;
    if (move === 'start') tree.closest<HTMLElement>('.room-nav-content')?.scrollTo({ top: 0 });
    void settleEdge(move).then(() => {
      const items = tree.querySelectorAll<HTMLElement>('[role="treeitem"]');
      items[move === 'end' ? items.length - 1 : 0]?.focus();
    });
  }

  // Rows measured on the way down change the list's height, so one scroll can stop short of the end.
  async function settleEdge(move: 'start' | 'end'): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (move === 'end') rowWindow.scrollToIndex(rooms.length - 1);
      await tick();
      await new Promise(requestAnimationFrame);
      if (move === 'start' ? rowWindow.first === 0 : rowWindow.last === rooms.length) return;
    }
  }

  function stillShownRow(item: RoomNavRow): boolean {
    const room = item.room;
    if (room === undefined) return false;
    if (pathname === roomHref(item)) return true;
    return hasUnread(roomList.badgeUnreadFor(room));
  }

  function roomHref(row: RoomNavRow) {
    const routeId = row.room
      ? roomPathParam(row.room, roomList.rooms)
      : roomPathParamFromId(row.roomId);
    if (directSection) {
      return resolve('/(app)/direct/[roomId]', { roomId: routeId });
    }

    if (row.parentSpaceId) {
      const parentSpace = findRoomByPathId(roomList.rooms, row.parentSpaceId);
      return resolve('/(app)/space/[spaceId]/[roomId]', {
        spaceId: parentSpace
          ? roomPathParam(parentSpace, roomList.rooms)
          : roomPathParamFromId(row.parentSpaceId),
        roomId: routeId,
      });
    }

    if (unspacedSection) {
      return resolve('/(app)/rooms/[roomId]', { roomId: routeId });
    }

    // The disabled Home layout redirects to /rooms and drops the selected room.
    if (!preferences.showHome) return roomSectionPath(roomList.rooms, row.roomId);

    return resolve('/(app)/home/[roomId]', { roomId: routeId });
  }

  function isRoom(item: RoomNavItem): item is RoomNavRow {
    return item.kind === 'room';
  }

  let sectionUnread = $derived(
    sectionRooms.some((item) => {
      const room = item.room;
      return room !== undefined && hasUnread(roomList.badgeUnreadFor(room));
    })
  );

  function markSectionRead(): void {
    markRoomsRead(
      sectionRooms.map((item) => item.room),
      core.rpc.timeline
    );
  }
</script>

<!-- eslint-disable @typescript-eslint/no-confusing-void-expression -- the rule
     reads every {@render} of a local snippet as a void expression -->
<section
  class="room-nav"
  data-sable="room-list"
  aria-label={listLabel}
  style:--room-nav-width={width === undefined ? undefined : String(width) + 'px'}
>
  <RoomNavHeader
    {activeSpace}
    {activeRoom}
    {title}
    {titleHref}
    {onNavigate}
    titleIcon={TitleIcon}
    {collapsed}
    hideSpaceBanner={!mobile && activeSpace !== null && pathname.endsWith('/lobby')}
    actions={roomSortControl}
    menuItems={listMenuItems}
  />

  {#snippet listMenuItems()}
    <RoomListMenuItems
      {activeSpace}
      {favouriteView}
      sortKey={collapsed ? sortKey : undefined}
      markReadDisabled={!sectionUnread}
      onMarkRead={markSectionRead}
      onInvite={(room) => {
        overlays.inviteRoomId = room.room_id;
      }}
      onSettings={(room) => {
        overlays.settingsRoomId = room.room_id;
      }}
      onLeave={(room) => {
        overlays.leaveRoomId = room.room_id;
      }}
    />
  {/snippet}

  {#snippet roomSortControl()}
    <RoomListSortButton {sortKey} spaceId={activeSpace?.room_id ?? null} />
  {/snippet}

  {#snippet navRoom(item: RoomNavRow, closed: boolean, position?: number)}
    {const href = $derived(roomHref(item))}
    <RoomNavRoom
      {item}
      {href}
      active={pathname === href}
      sectionClosed={closed}
      {position}
      setSize={rooms.length}
      {collapsed}
      named={unspacedSection}
      {iconMode}
      hasParent={spacedRoomIds.has(item.roomId)}
      {showBridgeBadges}
      {callRoomId}
      {callParticipants}
      {callVoiceStates}
      {overlays}
      {onNavigate}
      onOpen={navigateTo}
    />
  {/snippet}

  {#snippet navSpace(item: SpaceTreeSpace)}
    {const room = $derived(item.room)}
    {const name = $derived(room.display_name)}
    {const menu = $derived({ kind: 'room' as const, room, parentSpaceId: null })}
    {#if item.kind === 'category'}
      {const isClosed = $derived(sectionClosed(item.key))}
      <RoomRow
        threads={item.threads}
        depth={item.depth}
        {collapsed}
        tooltip={collapsed ? name : undefined}
        {overlays}
        {menu}
        aria-level={1}
        aria-label={collapsed ? `${name} (${i18n.t('nav.space')})` : undefined}
        aria-expanded={!isClosed}
        onclick={() => {
          toggleSection(item.key);
        }}
      >
        {#if !collapsed}
          <span class="category-name"><bdi>{name}</bdi></span>
        {/if}
        <CategoryCaret closed={isClosed} />
      </RoomRow>
    {:else}
      {const href = $derived(lobbyHref(room))}
      {const active = $derived(pathname === href)}
      <RoomRow
        rowKey={item.key}
        {href}
        threads={item.threads}
        depth={item.depth}
        {collapsed}
        tooltip={collapsed ? name : undefined}
        {overlays}
        {menu}
        aria-level={collapsed ? 1 : 2}
        draggable="false"
        data-sable="room-list-item"
        onclick={() => onNavigate?.(href)}
        aria-label={collapsed ? name : undefined}
        aria-current={active ? 'page' : undefined}
      >
        <span class="room-avatar">
          <Avatar
            class={['room-avatar-icon', { glyph: !room.display_avatar_url }]}
            id={room.display_avatar_url ? room.room_id : null}
            src={room.display_avatar_url}
            size="small"
            uniform
          >
            <RoomIcon
              roomKind={room.room_kind}
              joinRule={room.join_rule}
              weight={active ? 'fill' : 'regular'}
            />
          </Avatar>
        </span>
        {#if !collapsed}
          <RoomRowText {name} />
          <span class="room-link-icon" aria-hidden="true"><SquaresFourIcon /></span>
        {/if}
      </RoomRow>
    {/if}
  {/snippet}

  <div class="room-nav-content" {@attach rowWindow.scroller}>
    <RoomNavActions {pathname} {activeSpace} {collapsed} {onNavigate} />

    {#if !collapsed && activeSpace && preferences.showSpaceEvents && calendarRooms.length > 0}
      <SpaceEvents
        spaceId={roomPathParam(activeSpace, roomList.rooms)}
        rooms={calendarRooms}
        {onNavigate}
      />
    {/if}

    <RoomInvites {collapsed} {invites} />

    {#if !collapsed && activeSpaceId}
      <JoinRequestsCard
        roomId={activeSpaceId}
        onAll={() => navigateTo(`${resolve('/(app)/inbox')}?tab=requests`)}
      />
    {/if}

    <div
      role="tree"
      data-focus-region="rooms"
      aria-label={listLabel}
      {@attach rovingFocus({ tree: true, onBoundary: focusEdge })}
    >
      {#if favourites.length > 0}
        {#if !collapsed}
          <RoomListHeading
            label={i18n.t('nav.favourites')}
            closed={favouritesClosed}
            controls={favouritesListId}
            onToggle={() => {
              toggleSection('favourites');
            }}
          />
        {/if}
        <div id={favouritesListId} class={['room-list favourites', { collapsed }]}>
          {#each favourites as item (item.key)}
            {@render navRoom(item, favouritesClosed)}
          {/each}
        </div>
      {/if}

      {#if !collapsed}
        <RoomListHeading
          label={listLabel}
          closed={roomsClosed}
          controls={roomListId}
          onToggle={() => {
            toggleSection('rooms');
          }}
        />
      {/if}

      <div id={roomListId}>
        {#if sectionRooms.length === 0 && subspaces.length === 0}
          {#if !collapsed && !roomsClosed}
            <div class="empty-rooms">
              <p>{listEmpty}</p>
            </div>
          {/if}
        {:else}
          <div class={['room-list', { collapsed }]}>
            <div
              aria-hidden="true"
              style:height="{rowWindow.spaceBefore}px"
              {@attach rowWindow.start}
            ></div>
            {#each windowedRooms as { index, item } (item.key)}
              <div
                class={['window-row', { 'closed-row': roomsClosed && !stillShownRow(item) }]}
                data-index={index}
                {@attach rowWindow.measure}
              >
                {@render navRoom(item, roomsClosed, index + 1)}
              </div>
            {/each}
            <div aria-hidden="true" style:height="{rowWindow.spaceAfter}px"></div>
            {#each visibleSubspaces as item (item.key)}
              {#if isRoom(item)}
                {@render navRoom(item, false)}
              {:else}
                {@render navSpace(item)}
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    </div>
    {#if unspacedSection}<ReplacedRooms {collapsed} />{/if}
  </div>
</section>

<RoomNavOverlays
  {overlays}
  {pinnedSpaceIds}
  {onTogglePin}
  {onCallVolume}
  onLobby={(room) => {
    navigateTo(lobbyHref(room));
  }}
/>

<style>
  .room-nav {
    background: var(--bg-container);
    border-inline-end: var(--border-width) solid var(--bg-container-line);
    box-sizing: border-box;
    color: var(--bg-on-container);
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }

  p {
    margin: 0;
  }

  .room-nav-content {
    flex: 1;
    min-height: 0;
    overflow: hidden auto;
    overflow-anchor: none;
  }

  .window-row {
    display: grid;
    justify-items: inherit;
    min-width: 0;
  }

  .empty-rooms {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: var(--line-height-body);
    padding: var(--space-200) var(--space-400);
  }

  .room-list {
    display: grid;
    min-width: 0;
    padding: 0 var(--space-200) var(--space-200);
    -webkit-touch-callout: none;
    user-select: none;
  }

  /* A subspace heading opens a group, so it needs air above it to read as a
     break rather than as one more row. */
  .room-list > :where(:not(.closed-row)) ~ :global(.room-row-wrap:has(.room-category)) {
    margin-top: var(--space-300);
  }

  .room-list
    > :where(:not(.closed-row))
    ~ :global(.room-row-wrap:has(.room-category) :is(.thread-line, .thread-elbow)) {
    top: calc(-1 * var(--space-300));
  }

  .room-link-icon {
    align-items: center;
    display: flex;
    flex: none;
    opacity: var(--opacity-p300);
    padding-inline-end: var(--space-100);
  }

  .room-link-icon :global(svg) {
    height: var(--icon-size-small);
    width: var(--icon-size-small);
  }

  .category-name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .room-list.collapsed {
    justify-items: center;
    padding: 0 0 var(--space-200);
  }

  @media (--app-layout) {
    .room-nav {
      flex: 0 0 var(--room-nav-width);
      width: var(--room-nav-width);
    }
  }
</style>
