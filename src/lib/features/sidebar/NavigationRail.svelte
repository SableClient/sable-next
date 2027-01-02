<script lang="ts">
  import LeaveRoomDialog from '#lib/features/room/LeaveRoomDialog.svelte';
  import RoomSettingsDialog from '#lib/features/room/settings/RoomSettingsDialog.svelte';

  import RoomOptionsMenu from '#lib/features/room/RoomOptionsMenu.svelte';
  import type { Component } from 'svelte';
  import type { BridgeView, GroupMemberView, RoomListItemView } from '#src/generated/protocol';
  import { resolve } from '$app/paths';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { i18n } from '#lib/i18n.js';
  import { isPlainClick } from '#lib/ui/plain-click.js';
  import { goToPage, isRoomSwitch } from '#lib/features/room/room-navigation.js';
  import { DOUBLE_TAP_MS } from '#lib/ui/double-tap.js';
  import { isBridgedSpace } from '#lib/rooms/bridged-spaces.svelte.js';
  import { findRoomByPathId, roomPathParam, useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { addUnread } from '#lib/rooms/spaces.js';
  import type { UnreadCount } from '#lib/rooms/unread.js';
  import { NO_UNREAD, type RoomUnread } from '#lib/rooms/unread.js';
  import {
    folderName,
    mergeSpaces,
    refsEqual,
    type DropInstruction,
    type LayoutRef,
    type SidebarFolder,
    type SidebarItem,
  } from '#lib/spaces/sidebar-layout.js';
  import {
    DIRECT_PATHS_KEY,
    HOME_PATHS_KEY,
    ROOMS_PATHS_KEY,
    saveSpacePath,
    savedSpacePaths,
    isJoinedRoomPath,
    spaceNavigationHref,
  } from './space-paths.js';
  import { provideRail } from './rail-destinations.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { cursorAnchor, type CursorAnchor } from '#lib/ui/cursor-anchor.js';
  import { createDragList, type DropState } from '#lib/ui/drag-list.js';
  import { longPress, mouseContextMenu } from '#lib/ui/long-press.svelte.js';
  import { overlayScrollbar } from '#lib/ui/overlay-scrollbar.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import { toInitials } from '#lib/ui/primitives/initials.js';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import UnreadBadge from '#lib/ui/primitives/UnreadBadge.svelte';
  import { resolveUnreadBadge } from '#lib/ui/primitives/unread-badge.js';
  import { rovingFocus } from '#lib/ui/roving-focus.js';
  import '#lib/ui/primitives/nav-tab.css';
  import CaretUpIcon from 'phosphor-svelte/lib/CaretUpIcon';
  import HashIcon from 'phosphor-svelte/lib/HashIcon';
  import HouseIcon from 'phosphor-svelte/lib/HouseIcon';
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import UsersIcon from 'phosphor-svelte/lib/UsersIcon';
  import BridgeBadge from './BridgeBadge.svelte';
  import GroupAvatar from './GroupAvatar.svelte';
  import RailCallMark from './RailCallMark.svelte';
  import RailCreateMenu from './RailCreateMenu.svelte';
  import RailDisplayMenu from './RailDisplayMenu.svelte';
  import RailFolderMenu from './RailFolderMenu.svelte';
  import RailFolderTiles from './RailFolderTiles.svelte';
  import RailSectionMenu from './RailSectionMenu.svelte';
  import { unreadLabel } from './unread-label.js';
  import UserQuickTools from './UserQuickTools.svelte';
  import ResponsivePopover from '#lib/ui/primitives/ResponsivePopover.svelte';
  import AlertList, { alertListState } from './AlertList.svelte';

  type RailSection = 'home' | 'unspaced' | 'direct';

  type RailItem = {
    href: string;
    roomId?: string;
    activePrefix: string;
    label: string;
    icon?: Component;
    initial?: string;
    avatar?: string | null;
    group?: GroupMemberView[];
    navigateHref?: string;
    unread?: UnreadCount;
    dm?: boolean;
    section?: RailSection;
    badge?: boolean;
    inCall?: boolean;
    /** Read live by room id, so a space's avatar does not re-run on every unread change. */
    space?: boolean;
  };

  type SpaceRailItem = RailItem & { roomId: string };

  interface Props {
    pathname?: string;
    spaces: readonly RoomListItemView[];
    spaceUnread?: ReadonlyMap<string, UnreadCount>;
    callSpaces?: ReadonlySet<string>;
    voiceSpaces?: ReadonlySet<string>;
    homeUnread?: UnreadCount;
    unspacedUnread?: UnreadCount;
    directRooms?: readonly RoomListItemView[];
    directUnread?: UnreadCount;
    unreadFor: RoomUnread;
    mobile?: boolean;
    compact?: boolean;
    onNavigate?: (href: string) => void;
    layout?: readonly SidebarItem[];
    openFolders?: ReadonlySet<string>;
    onToggleFolder?: (folderId: string) => void;
    onCollapseFolders?: () => void;
    onRenameFolder?: (folder: SidebarFolder) => void;
    onChangeFolderIcon?: (folder: SidebarFolder) => void;
    onChangeSpaceIcon?: (roomId: string) => void;
    onUngroupFolder?: (folderId: string) => void;
    onMarkFolderRead?: (folder: SidebarFolder) => void;
    onRemoveFromFolder?: (roomId: string, folderId: string) => void;
    onReorder?: (source: LayoutRef, target: LayoutRef, instruction: DropInstruction) => void;
    onMarkSectionRead?: (section: RailSection) => void;
    pinnedSpaceIds?: ReadonlySet<string>;
    onUnpin?: (roomId: string) => void;
  }

  let {
    pathname = page.url.pathname,
    spaces,
    spaceUnread = new Map(),
    callSpaces = new Set(),
    voiceSpaces = new Set(),
    homeUnread = NO_UNREAD,
    unspacedUnread = NO_UNREAD,
    directRooms = [],
    directUnread = NO_UNREAD,
    unreadFor,
    mobile = false,
    compact = false,
    onNavigate,
    layout = [],
    openFolders = new Set(),
    onToggleFolder,
    onCollapseFolders,
    onRenameFolder,
    onChangeFolderIcon,
    onChangeSpaceIcon,
    onUngroupFolder,
    onMarkFolderRead,
    onRemoveFromFolder,
    onReorder,
    onMarkSectionRead,
    pinnedSpaceIds = new Set(),
    onUnpin,
  }: Props = $props();

  const roomList = useRoomList();
  const uid = $props.id();

  function unreadId(key: string): string {
    return `${uid}-unread-${key}`;
  }

  function voiceId(key: string): string {
    return `${uid}-voice-${key}`;
  }

  function describedBy(props: Record<string, unknown>, id: string): string {
    const own = props['aria-describedby'];
    return typeof own === 'string' ? `${own} ${id}` : id;
  }
  const homeRoot = resolve('/(app)/home');
  const roomsRoot = resolve('/(app)/rooms');
  const directRoot = resolve('direct');
  const sectionRoots = [
    [HOME_PATHS_KEY, homeRoot],
    [ROOMS_PATHS_KEY, roomsRoot],
    [DIRECT_PATHS_KEY, directRoot],
  ] as const;
  let spacePaths = $state(savedSpacePaths());
  let dragged = $state<LayoutRef | null>(null);
  let dropState = $state<DropState<LayoutRef> | null>(null);

  let items = $derived<readonly RailItem[]>([
    ...(preferences.showHome
      ? [
          {
            href: homeRoot,
            activePrefix: '/home',
            navigateHref: sectionHref(HOME_PATHS_KEY, homeRoot),
            icon: HouseIcon,
            label: 'nav.home',
            unread: homeUnread,
            section: 'home',
            badge: false,
          } satisfies RailItem,
        ]
      : []),
    {
      href: roomsRoot,
      activePrefix: '/rooms',
      navigateHref: sectionHref(ROOMS_PATHS_KEY, roomsRoot),
      icon: preferences.showHome ? HashIcon : HouseIcon,
      label: 'nav.unspaced',
      unread: unspacedUnread,
      section: 'unspaced',
    },
    ...(preferences.showSearch
      ? [
          {
            href: resolve('/(app)/search'),
            activePrefix: '/search',
            icon: MagnifyingGlassIcon,
            label: 'common.searchMessages',
          } satisfies RailItem,
        ]
      : []),
    {
      href: directRoot,
      activePrefix: '/direct',
      navigateHref: sectionHref(DIRECT_PATHS_KEY, directRoot),
      icon: UsersIcon,
      label: 'common.directMessages',
      unread: directUnread,
      dm: true,
      section: 'direct',
    },
  ]);

  let spacesById = $derived(new Map(spaces.map((space) => [space.room_id, space])));
  let entries = $derived(
    mergeSpaces(
      layout,
      spaces.map((space) => space.room_id)
    )
  );
  let directItems = $derived<RailItem[]>(
    directRooms.map((room) => {
      const name = spaceName(room.name, room.room_id);
      const href = resolve('/(app)/direct/[roomId]', {
        roomId: roomPathParam(room, roomList.rooms),
      });

      return {
        href,
        activePrefix: href,
        roomId: room.room_id,
        initial: toInitials(name),
        avatar: room.avatar_url,
        group: room.group_members,
        label: name,
        unread: unreadFor(room),
        dm: true,
      };
    })
  );

  let createOpen = $state(false);
  let createAnchor = $state.raw<HTMLElement | null>(null);

  function openCreateMenu(event: MouseEvent): void {
    if (event.currentTarget instanceof HTMLElement) createAnchor = event.currentTarget;
    createOpen = true;
  }

  function navigateTo(href: string): void {
    if (onNavigate) onNavigate(href);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- every rail href is built with resolve()
    else void goto(href);
  }

  function under(path: string, root: string): boolean {
    return path === root || path.startsWith(`${root}/`);
  }

  function decodedSegment(path: string, root: string): string | null {
    if (!path.startsWith(`${root}/`)) return null;
    const segment = path.slice(root.length + 1);
    if (segment.includes('/')) return null;
    try {
      return decodeURIComponent(segment);
    } catch {
      return null;
    }
  }

  function samePathRoom(previous: string | null, current: string): boolean {
    if (previous === null) return false;
    const idOf = (pathId: string) => findRoomByPathId(roomList.rooms, pathId)?.room_id ?? pathId;
    return idOf(previous) === idOf(current);
  }

  function tabHref(root: string, savedPath: string | undefined, fallback: string): string {
    if (!mobile) return spaceNavigationHref(root, savedPath, fallback);
    const joined = (pathId: string) => findRoomByPathId(roomList.rooms, pathId)?.state === 'joined';
    return savedPath !== undefined && isJoinedRoomPath(root, savedPath, joined) ? savedPath : root;
  }

  function sectionHref(key: string, root: string): string {
    return tabHref(root, spacePaths[key], root);
  }

  function spaceName(name: string | null, roomId: string): string {
    return name ?? roomId;
  }

  function outlined(item: RailItem): boolean {
    return item.icon !== undefined || item.dm === true;
  }

  let alertListPopoverAnchor = $state.raw<HTMLElement | null>(null);
  let railThumb = $state.raw<HTMLElement>();

  let displayAnchor = $state.raw<CursorAnchor | null>(null);
  let displayOpen = $state(false);

  function openDisplayMenu(event: MouseEvent): void {
    const target = event.target;
    if (mobile) return;
    if (target instanceof Element && target.closest('a, button, [role="button"]')) return;

    event.preventDefault();
    displayAnchor = cursorAnchor(event);
    displayOpen = true;
  }

  let contextSpace = $state.raw<RoomListItemView | null>(null);
  let contextAnchor = $state.raw<CursorAnchor | null>(null);
  let contextOpen = $state(false);
  let sectionMenu = $state.raw<{ section: RailSection; unread: UnreadCount; dm: boolean } | null>(
    null
  );
  let sectionAnchor = $state.raw<CursorAnchor | null>(null);
  let sectionOpen = $state(false);
  let folderMenu = $state.raw<SidebarFolder | null>(null);
  let folderAnchor = $state.raw<CursorAnchor | null>(null);
  let folderOptionsOpen = $state(false);
  let contextFolderId = $state<string | null>(null);
  let settingsRoomId = $state<string | null>(null);
  let leaveRoomId = $state<string | null>(null);

  let settingsRoom = $derived(spaces.find((space) => space.room_id === settingsRoomId) ?? null);
  let leaveRoom = $derived(spaces.find((space) => space.room_id === leaveRoomId) ?? null);

  function openSpaceContextMenu(event: MouseEvent, roomId: string): void {
    const space = spacesById.get(roomId);
    if (space === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    contextSpace = space;
    contextFolderId = null;
    contextAnchor = cursorAnchor(event);
    contextOpen = true;
  }

  function entryRef(item: SidebarItem): LayoutRef {
    return item.kind === 'space'
      ? { kind: 'space', room_id: item.room_id, folder_id: null }
      : { kind: 'folder', folder_id: item.id };
  }

  let contextIndex = $derived.by(() => {
    const space = contextSpace;
    if (space === null) return -1;
    return entries.findIndex((entry) => entry.kind === 'space' && entry.room_id === space.room_id);
  });

  function moveContextSpace(direction: 'up' | 'down'): void {
    if (contextSpace === null || contextIndex === -1) return;
    const targetIndex = direction === 'up' ? contextIndex - 1 : contextIndex + 1;
    if (targetIndex < 0 || targetIndex >= entries.length) return;

    onReorder?.(
      { kind: 'space', room_id: contextSpace.room_id, folder_id: null },
      entryRef(entries[targetIndex]),
      direction === 'up' ? 'above' : 'below'
    );
  }

  function openSectionMenu(event: MouseEvent, item: RailItem, section: RailSection): void {
    event.preventDefault();
    event.stopPropagation();
    sectionMenu = { section, unread: item.unread ?? NO_UNREAD, dm: item.dm ?? false };
    sectionAnchor = cursorAnchor(event);
    sectionOpen = true;
  }

  function openFolderMenu(event: MouseEvent, folder: SidebarFolder): void {
    event.preventDefault();
    event.stopPropagation();
    folderMenu = folder;
    folderAnchor = cursorAnchor(event);
    folderOptionsOpen = true;
  }

  function openRemoveMenu(event: MouseEvent, roomId: string, folderId: string): void {
    event.preventDefault();
    event.stopPropagation();
    const space = spacesById.get(roomId);
    if (space === undefined) return;
    contextSpace = space;
    contextFolderId = folderId;
    contextAnchor = cursorAnchor(event);
    contextOpen = true;
  }

  function spaceBridge(roomId: string): BridgeView | null {
    if (!preferences.showBridgeBadges || !isBridgedSpace(roomId)) return null;
    const space = spacesById.get(roomId);
    if (space === undefined) return null;
    if (space.bridge) return space.bridge;
    for (const child of space.space_children) {
      const bridge = roomList.byId(child.room_id)?.bridge;
      if (bridge) return bridge;
    }
    return null;
  }

  function spaceItem(roomId: string): SpaceRailItem | null {
    const space = spacesById.get(roomId);
    if (space === undefined) return null;

    const name = spaceName(space.name, space.room_id);
    const href = resolve('/(app)/space/[spaceId]', {
      spaceId: roomPathParam(space, roomList.rooms),
    });
    const lobby = resolve('/(app)/space/[spaceId]/lobby', {
      spaceId: roomPathParam(space, roomList.rooms),
    });
    const savedPath = spacePaths[space.room_id];

    return {
      href,
      activePrefix: href,
      roomId: space.room_id,
      navigateHref: tabHref(href, savedPath, lobby),
      initial: toInitials(name),
      label: name,
      space: true,
    };
  }

  function spaceItems(roomIds: readonly string[]): SpaceRailItem[] {
    return roomIds.flatMap((roomId) => spaceItem(roomId) ?? []);
  }

  function folderLabel(folder: SidebarFolder): string {
    return (
      folderName(folder, (roomId) => spacesById.get(roomId)?.name ?? null) ?? i18n.t('nav.folder')
    );
  }

  function knownContent(folder: SidebarFolder): string[] {
    return folder.content.filter((roomId) => spacesById.has(roomId));
  }

  function folderUnread(folder: SidebarFolder): UnreadCount {
    return folder.content.reduce(
      (total, roomId) => addUnread(total, spaceUnread.get(roomId) ?? NO_UNREAD),
      NO_UNREAD
    );
  }

  function folderActive(folder: SidebarFolder): boolean {
    return folder.content.some((roomId) => {
      const item = spaceItem(roomId);
      return item !== null && isActive(item);
    });
  }

  function folderOpen(folder: SidebarFolder): boolean {
    return openFolders.has(folder.id);
  }

  function isActive(item: RailItem): boolean {
    if (item.initial) {
      return pathname.startsWith(`${item.activePrefix}/`) || pathname === item.activePrefix;
    }

    return pathname.startsWith(item.activePrefix);
  }

  function itemHref(item: RailItem, active: boolean): string {
    const inside = active && (item.section === 'home' || item.section === 'unspaced');
    const landing = !mobile && inside && pathname !== item.href;
    return landing ? item.href : (item.navigateHref ?? item.href);
  }

  // Spaces in a collapsed folder stay reachable; the folder tile shows as current while one is open.
  function railDestinations() {
    const spaceIds = entries.flatMap((entry) =>
      entry.kind === 'space' ? [entry.room_id] : entry.content
    );
    return [...items.filter((item) => item.section !== undefined), ...spaceItems(spaceIds)].map(
      (item) => ({ href: item.navigateHref ?? item.href, active: isActive(item) })
    );
  }

  $effect(() => {
    // A desktop rail tab is a plain link, so this follows the same history as clicking it.
    if (!mobile) return provideRail({ destinations: railDestinations, navigate: navigateTo });
  });

  let lastTap: { href: string; time: number } | null = null;

  function navigate(item: RailItem, event: MouseEvent): void {
    const href = item.navigateHref ?? item.href;
    const repeated = lastTap?.href === item.href && event.timeStamp - lastTap.time <= DOUBLE_TAP_MS;
    lastTap = repeated ? null : { href: item.href, time: event.timeStamp };
    if (repeated && href !== item.href && isPlainClick(event)) {
      event.preventDefault();
      goToPage(href);
      return;
    }
    if (onNavigate) {
      onNavigate(href);
      return;
    }
    if (href === item.href || !isPlainClick(event)) return;
    event.preventDefault();
    if (new URL(href, page.url.href).pathname === page.url.pathname) return;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- every rail href is built with resolve()
    void goto(href, { replace: isRoomSwitch(href), state: { mobileDrawer: 'open' } });
  }

  function dropping(ref: LayoutRef, instruction: DropInstruction): boolean {
    return (
      dropState !== null && dropState.instruction === instruction && refsEqual(dropState.item, ref)
    );
  }

  function isDragged(ref: LayoutRef): boolean {
    return dragged !== null && refsEqual(dragged, ref);
  }

  const noAttachment = (): undefined => undefined;
  const dragList = createDragList<LayoutRef>(refsEqual);

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never read reactively
  const layoutRefs = new Map<string, LayoutRef>();
  function stableRef(ref: LayoutRef): LayoutRef {
    const key = JSON.stringify(ref);
    const known = layoutRefs.get(key);
    if (known) return known;
    layoutRefs.set(key, ref);
    return ref;
  }

  function dragSource(ref: LayoutRef) {
    return mobile
      ? noAttachment
      : dragList.draggable(ref, (next) => {
          dragged = next;
        });
  }

  function dropTarget(ref: LayoutRef, allowInto: boolean) {
    return mobile
      ? noAttachment
      : dragList.dropTarget(ref, {
          allowInto,
          onState: (next) => {
            dropState = next;
          },
          onDrop: (source, target, instruction) => {
            onReorder?.(source, target, instruction);
          },
        });
  }

  const monitor = dragList.autoScroll();
  let previousPath = '';

  afterNavigate(() => {
    const kept = [...new URLSearchParams(page.url.search)].filter(([key]) => key !== 'event');
    const search = new URLSearchParams(kept).toString();
    const path = `${page.url.pathname}${search ? `?${search}` : ''}${page.url.hash}`;
    const space = spaces.find((candidate) => {
      const href = resolve('/(app)/space/[spaceId]', {
        spaceId: roomPathParam(candidate, roomList.rooms),
      });
      return path === href || path.startsWith(`${href}/`);
    });
    const key = sectionRoots.find(([, root]) => under(path, root))?.[0] ?? space?.room_id;
    const spaceParam = page.params.spaceId;
    const bounced = spaceParam
      ? sectionRoots.find(([, root]) =>
          samePathRoom(decodedSegment(previousPath, root), spaceParam)
        )
      : undefined;
    previousPath = page.url.pathname;

    if (bounced) {
      spacePaths = { ...spacePaths, [bounced[0]]: bounced[1] };
      saveSpacePath(bounced[0], bounced[1]);
    }
    if (mobile && page.params.roomId === undefined) return;
    if (key === undefined || spacePaths[key] === path) return;

    spacePaths = { ...spacePaths, [key]: path };
    saveSpacePath(key, path);
  });
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- every rail href is
     built with resolve() above; resolving again here would double the base path -->
<!-- eslint-disable @typescript-eslint/no-confusing-void-expression -- a local
     snippet types as returning void, and the rule reads every {@render} of one
     as a void expression in an expression position -->
{#snippet nothing()}{/snippet}

{#snippet unreadMark(count: UnreadCount | undefined, dm: boolean, id: string)}
  <UnreadBadge counts={count} {dm} {id} label={unreadLabel(count)} />
{/snippet}

{#snippet itemBody(item: RailItem, active: boolean)}
  {#if item.icon}
    <span class="icon" aria-hidden="true"><item.icon weight={active ? 'fill' : 'regular'} /></span>
  {:else if item.group && item.group.length > 0}
    <GroupAvatar members={item.group} --group-avatar-size="var(--avatar-size-400)" />
  {:else}
    {const avatar = $derived(
      item.space && item.roomId ? spacesById.get(item.roomId)?.display_avatar_url : item.avatar
    )}
    <Avatar
      class="space-initial"
      id={item.roomId ?? null}
      src={avatar}
      initials={item.initial}
      uniform
    />
  {/if}
  {#if item.badge !== false}
    {@render unreadMark(
      item.space && item.roomId ? spaceUnread.get(item.roomId) : item.unread,
      item.dm ?? false,
      unreadId(item.roomId ?? item.href)
    )}
  {/if}
  {#if item.space && item.roomId}
    {const bridge = $derived(spaceBridge(item.roomId))}
    {#if bridge}<BridgeBadge {bridge} />{/if}
  {/if}
  {#if item.space && item.roomId ? callSpaces.has(item.roomId) : item.inCall}
    <RailCallMark />
  {:else if item.space && item.roomId && voiceSpaces.has(item.roomId)}
    <RailCallMark others id={voiceId(item.roomId)} />
  {/if}
{/snippet}

{#snippet itemLink(item: RailItem, props: Record<string, unknown>, level: number)}
  {const active = $derived(isActive(item))}
  <a
    {...props}
    role="treeitem"
    aria-level={level}
    class={[
      'rail-item nav-tab nav-tab-side selection-layer',
      { 'nav-tab-outlined': outlined(item), 'space-item': Boolean(item.initial) },
    ]}
    href={itemHref(item, active)}
    draggable="false"
    onclick={
      mobile
        ? (event) => {
            navigate(item, event);
          }
        : undefined
    }
    aria-label={i18n.t(item.label)}
    aria-describedby={describedBy(
      props,
      item.space && item.roomId && voiceSpaces.has(item.roomId)
        ? `${unreadId(item.roomId)} ${voiceId(item.roomId)}`
        : unreadId(item.roomId ?? item.href)
    )}
    aria-current={active ? 'page' : undefined}
  >
    <span class="nav-tab-hit-area" aria-hidden="true"></span>
    {@render itemBody(item, active)}
  </a>
{/snippet}

{#snippet railItem(item: RailItem, level = 1)}
  {#if mobile}
    {@render itemLink(item, {}, level)}
  {:else}
    {const label = $derived(i18n.t(item.label))}
    {#snippet trigger({ props }: { props: Record<string, unknown> })}
      {@render itemLink(item, props, level)}
    {/snippet}
    <Tooltip {label} side="right" {trigger} />
  {/if}
{/snippet}

{#snippet createButton(props: Record<string, unknown>)}
  <button
    {...props}
    type="button"
    role="treeitem"
    aria-level="1"
    class="rail-item nav-tab nav-tab-side nav-tab-outlined selection-layer"
    aria-label={i18n.t('nav.add')}
    aria-haspopup="menu"
    onclick={openCreateMenu}
  >
    <span class="nav-tab-hit-area" aria-hidden="true"></span>
    <span class="icon" aria-hidden="true">
      <PlusIcon weight={createOpen ? 'fill' : 'regular'} />
    </span>
  </button>
{/snippet}

{#snippet sectionItem(item: RailItem, section: RailSection)}
  <div
    class="rail-menu-anchor rail-section-anchor"
    role="presentation"
    oncontextmenu={mouseContextMenu((event) => {
      openSectionMenu(event, item, section);
    })}
    {@attach longPress({
      onPress: (event) => {
        openSectionMenu(event, item, section);
      },
    })}
  >
    {@render railItem(item)}
  </div>
{/snippet}

{#snippet spaceSlotBody(item: RailItem, ref: LayoutRef, folderId?: string)}
  <div
    class={[
      'rail-slot',
      {
        nested: folderId !== undefined,
        'drop-above': dropping(ref, 'above'),
        'drop-below': dropping(ref, 'below'),
        'drop-into': dropping(ref, 'into'),
        dragged: isDragged(ref),
      },
    ]}
    {@attach dragSource(ref)}
    {@attach dropTarget(ref, folderId === undefined)}
  >
    {@render railItem(item, folderId === undefined ? 1 : 2)}
  </div>
{/snippet}

{#snippet spaceSlot(item: SpaceRailItem, folderId?: string)}
  {const ref = $derived(
    stableRef({
      kind: 'space',
      room_id: item.roomId,
      folder_id: folderId ?? null,
    })
  )}
  {#if folderId === undefined}
    <div
      class="rail-menu-anchor"
      oncontextmenu={mouseContextMenu((event) => {
        openSpaceContextMenu(event, item.roomId);
      })}
      role="presentation"
      {@attach longPress({
        onPress: (event) => {
          openSpaceContextMenu(event, item.roomId);
        },
      })}
    >
      {@render spaceSlotBody(item, ref)}
    </div>
  {:else}
    <div
      class="rail-menu-anchor"
      role="presentation"
      oncontextmenu={mouseContextMenu((event) => {
        openRemoveMenu(event, item.roomId, folderId);
      })}
      {@attach longPress({
        onPress: (event) => {
          openRemoveMenu(event, item.roomId, folderId);
        },
      })}
    >
      {@render spaceSlotBody(item, ref, folderId)}
    </div>
  {/if}
{/snippet}

{#snippet folderButton(folder: SidebarFolder, props: Record<string, unknown>)}
  <button
    {...props}
    type="button"
    role="treeitem"
    aria-level="1"
    class="rail-item folder-preview nav-tab nav-tab-side selection-layer"
    data-current={folderActive(folder) ? 'true' : undefined}
    aria-expanded="false"
    aria-label={i18n.t('nav.folderExpand', { name: folderLabel(folder) })}
    aria-describedby={describedBy(props, unreadId(folder.id))}
    onclick={() => {
      onToggleFolder?.(folder.id);
    }}
  >
    <span class="nav-tab-hit-area" aria-hidden="true"></span>
    {#if folder.icon}
      <Avatar
        class="space-initial"
        id={folder.id}
        src={folder.icon}
        name={folderLabel(folder)}
        uniform
      />
    {:else}
      <RailFolderTiles roomIds={knownContent(folder)} spaces={spacesById} />
    {/if}
    {@render unreadMark(folderUnread(folder), false, unreadId(folder.id))}
  </button>
{/snippet}

{#snippet closedFolder(folder: SidebarFolder)}
  {const ref = $derived(stableRef({ kind: 'folder', folder_id: folder.id }))}
  <div
    class={[
      'rail-slot',
      {
        'drop-above': dropping(ref, 'above'),
        'drop-below': dropping(ref, 'below'),
        'drop-into': dropping(ref, 'into'),
        dragged: isDragged(ref),
      },
    ]}
    role="presentation"
    oncontextmenu={mouseContextMenu((event) => {
      openFolderMenu(event, folder);
    })}
    {@attach dragSource(ref)}
    {@attach dropTarget(ref, true)}
    {@attach longPress({
      onPress: (event) => {
        openFolderMenu(event, folder);
      },
    })}
  >
    {#if mobile}
      {@render folderButton(folder, {})}
    {:else}
      {const label = $derived(folderLabel(folder))}
      {#snippet trigger({ props: triggerProps }: { props: Record<string, unknown> })}
        {@render folderButton(folder, triggerProps)}
      {/snippet}
      <Tooltip {label} side="right" {trigger} />
    {/if}
  </div>
{/snippet}

{#snippet openFolder(folder: SidebarFolder)}
  {const ref = $derived(stableRef({ kind: 'folder', folder_id: folder.id }))}
  <div
    class={[
      'folder-open',
      { 'drop-above': dropping(ref, 'above'), 'drop-below': dropping(ref, 'below') },
    ]}
    {@attach dropTarget(ref, false)}
  >
    <div class="folder-card">
      <button
        type="button"
        role="treeitem"
        aria-level="1"
        aria-selected="false"
        aria-owns={`folder-children-${folder.id}`}
        class="folder-collapse"
        aria-expanded="true"
        aria-label={i18n.t('nav.folderCollapse', { name: folderLabel(folder) })}
        onclick={() => {
          onToggleFolder?.(folder.id);
        }}
        oncontextmenu={mouseContextMenu((event) => {
          openFolderMenu(event, folder);
        })}
        {@attach longPress({
          onPress: (event) => {
            openFolderMenu(event, folder);
          },
        })}
      >
        <CaretUpIcon weight="fill" />
      </button>
      <div class="folder-children" id={`folder-children-${folder.id}`} role="group">
        {#each spaceItems(folder.content) as item (item.roomId)}
          {@render spaceSlot(item, folder.id)}
        {/each}
      </div>
    </div>
  </div>
{/snippet}

<nav
  class="rail"
  data-sable="space-rail"
  aria-label={i18n.t('nav.navigation')}
  oncontextmenu={mouseContextMenu(openDisplayMenu)}
>
  <div
    class="rail-scroll scrollbar-hidden"
    role="tree"
    data-focus-region="spaces"
    aria-orientation="vertical"
    aria-label={i18n.t('nav.navigation')}
    {@attach mobile ? noAttachment : monitor}
    {@attach rovingFocus({ tree: true })}
    {@attach overlayScrollbar(railThumb)}
  >
    <ul class="rail-stack" role="presentation">
      {#each [...items, ...directItems] as item (item.roomId ?? item.href)}
        <li role="presentation">
          {#if item.section !== undefined}
            {@render sectionItem(item, item.section)}
          {:else}
            {@render railItem(item)}
          {/if}
        </li>
      {/each}
    </ul>
    {#if entries.length > 0}
      <div class="rail-separator" role="presentation"></div>
      <ul class="rail-stack" role="presentation">
        {#each entries as entry (entry.kind === 'space' ? entry.room_id : entry.id)}
          <li role="presentation">
            {#if entry.kind === 'space'}
              {#each spaceItems([entry.room_id]) as item (item.roomId)}
                {@render spaceSlot(item)}
              {/each}
            {:else if knownContent(entry).length === 0}
              {@render nothing()}
            {:else if folderOpen(entry)}
              {@render openFolder(entry)}
            {:else}
              {@render closedFolder(entry)}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <ul class="rail-stack" role="presentation">
      <li role="presentation">
        {#if mobile}
          {@render createButton({})}
        {:else}
          {#snippet trigger({ props }: { props: Record<string, unknown> })}
            {@render createButton(props)}
          {/snippet}
          <Tooltip label={i18n.t('nav.add')} side="right" {trigger} />
        {/if}
      </li>
    </ul>
  </div>
  <div class="rail-thumb" aria-hidden="true" bind:this={railThumb}></div>
  {#if !mobile && compact}
    {#if alertListPopoverAnchor}
      <ResponsivePopover
        label={i18n.t('nav.alerts')}
        closeLabel={i18n.t('common.close')}
        side="right"
        align="start"
        class="sidebar-popover alert-popover menu-surface"
        sideOffset={8}
        anchor={alertListPopoverAnchor}
        bind:open={alertListState.open}
      >
        <AlertList isDrawer={false} />
      </ResponsivePopover>
    {/if}
    <div bind:this={alertListPopoverAnchor}>
      <UserQuickTools compact />
    </div>
  {/if}
</nav>

{#if !mobile}
  <RailDisplayMenu
    bind:open={displayOpen}
    anchor={displayAnchor}
    foldersOpen={openFolders.size > 0}
    {onCollapseFolders}
  />
{/if}

<RailCreateMenu bind:open={createOpen} anchor={createAnchor} onNavigate={navigateTo} />

{#if sectionMenu}
  {const menu = $derived(sectionMenu)}
  <RailSectionMenu
    bind:open={sectionOpen}
    anchor={sectionAnchor}
    markReadDisabled={resolveUnreadBadge(menu.unread, preferences, menu.dm) === null}
    onMarkRead={() => {
      onMarkSectionRead?.(menu.section);
    }}
  />
{/if}

{#if folderMenu}
  <RailFolderMenu
    bind:open={folderOptionsOpen}
    anchor={folderAnchor}
    folder={folderMenu}
    foldersOpen={openFolders.size > 0}
    onMarkRead={onMarkFolderRead}
    onRename={onRenameFolder}
    onChangeIcon={onChangeFolderIcon}
    onUngroup={onUngroupFolder}
    {onCollapseFolders}
  />
{/if}

{#if contextSpace}
  {#key contextSpace.room_id}
    <RoomOptionsMenu
      room={contextSpace}
      anchor={contextAnchor}
      align="start"
      side="right"
      bind:open={contextOpen}
      onSettings={(room: RoomListItemView) => {
        settingsRoomId = room.room_id;
      }}
      onLeave={(room: RoomListItemView) => {
        leaveRoomId = room.room_id;
      }}
      onMoveUp={
        mobile && contextIndex > 0
          ? () => {
              moveContextSpace('up');
            }
          : undefined
      }
      onMoveDown={
        mobile && contextIndex !== -1 && contextIndex < entries.length - 1
          ? () => {
              moveContextSpace('down');
            }
          : undefined
      }
      onChangeIcon={
        onChangeSpaceIcon
          ? () => {
              if (contextSpace) onChangeSpaceIcon(contextSpace.room_id);
            }
          : undefined
      }
      onRemoveFromFolder={
        contextFolderId !== null
          ? () => {
              if (contextSpace && contextFolderId !== null)
                onRemoveFromFolder?.(contextSpace.room_id, contextFolderId);
            }
          : undefined
      }
      onUnpin={
        onUnpin && pinnedSpaceIds.has(contextSpace.room_id)
          ? () => {
              if (contextSpace) onUnpin(contextSpace.room_id);
            }
          : undefined
      }
    />
  {/key}
{/if}

{#if settingsRoom}
  <RoomSettingsDialog
    open
    room={settingsRoom}
    onOpenChange={(next) => {
      if (!next) settingsRoomId = null;
    }}
  />
{/if}

{#if leaveRoom}
  <LeaveRoomDialog
    open
    room={leaveRoom}
    onOpenChange={(next) => {
      if (!next) leaveRoomId = null;
    }}
  />
{/if}

<style>
  .rail-slot :global(.avatar-root) {
    pointer-events: none;
  }

  .rail {
    background: var(--bg-container);
    border-inline-end: var(--border-width) solid var(--bg-container-line);
    box-sizing: border-box;
    color: var(--bg-on-container);
    display: flex;
    flex: 0 0 var(--navigation-rail-width);
    flex-direction: column;
    min-height: 0;
    position: relative;
    -webkit-touch-callout: none;
    user-select: none;
    width: var(--navigation-rail-width);
  }

  .rail-scroll {
    flex: 1;
    min-height: 0;
    overflow: hidden auto;
  }

  .rail-thumb {
    background: var(--surface-container-line);
    border-radius: var(--radius-pill);
    inset-block-start: 0;
    inset-inline-end: calc(var(--border-width) * 2);
    position: absolute;
    width: calc(0.5rem - var(--border-width) * 4);
  }

  .rail-separator {
    background: var(--bg-container-line);
    block-size: var(--border-width);
    margin: 0 auto;
    width: 1.5rem;
  }

  .rail-stack {
    align-items: center;
    display: flex;
    flex-direction: column;
    gap: var(--space-300);
    list-style: none;
    margin: 0;
    padding: var(--space-300) 0 var(--space-200);
  }

  .icon {
    display: flex;
  }

  .icon :global(svg) {
    height: var(--icon-size-medium);
    width: var(--icon-size-medium);
  }

  .rail-menu-anchor {
    display: contents;
  }

  .rail-slot {
    position: relative;
  }

  .rail-slot.dragged {
    opacity: 0.4;
  }

  .rail-slot.drop-above::after,
  .rail-slot.drop-below::after,
  .folder-open.drop-above::after,
  .folder-open.drop-below::after {
    background: var(--primary-main);
    border-radius: var(--radius-pill);
    content: '';
    height: 2px;
    inset-inline: 0;
    pointer-events: none;
    position: absolute;
  }

  .rail-slot.drop-above::after,
  .folder-open.drop-above::after {
    top: -0.5rem;
  }

  .rail-slot.drop-below::after,
  .folder-open.drop-below::after {
    bottom: -0.5rem;
  }

  .rail-slot.nested.drop-above::after {
    top: -0.375rem;
  }

  .rail-slot.nested.drop-below::after {
    bottom: -0.375rem;
  }

  .rail-slot.drop-into :global(.rail-item) {
    outline: 2px solid var(--primary-main);
    outline-offset: 1px;
  }

  .folder-preview {
    border: 0;
    height: auto;
    min-height: 2.625rem;
    outline: var(--border-width) solid var(--bg-container-line);
    outline-offset: calc(var(--border-width) * -1);
    padding: var(--space-100);
  }

  .folder-preview :global(.avatar-root) {
    aspect-ratio: 1;
    height: auto;
  }

  .folder-open {
    position: relative;
    width: var(--avatar-size-400);
  }

  .folder-card {
    align-items: center;
    background: transparent;
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radii-500);
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    padding: var(--space-100) 0;
  }

  .folder-children {
    align-items: center;
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
  }

  .folder-card .rail-slot.nested :global(.rail-item) {
    height: 2.125rem;
    width: 2.125rem;
  }

  .folder-collapse {
    align-items: center;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    height: 2.125rem;
    justify-content: center;
    padding: 0;
    width: 2.125rem;
  }

  .folder-collapse:hover {
    background: var(--bg-container-hover);
  }

  .folder-collapse:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  :global(.sidebar-popover) {
    margin-bottom: var(--space-200);
  }
</style>
