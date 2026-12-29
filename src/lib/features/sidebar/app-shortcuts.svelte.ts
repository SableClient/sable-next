import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CallSession } from '#lib/features/call/call-session.svelte.js';
import {
  backToRoomList,
  contextSearchPath,
  createRoomPath,
  trackRouteFocus,
} from '#lib/features/room/room-navigation.js';
import type { OpenRoomSearch } from '#lib/features/room/room-panels.svelte.js';
import { MESSAGE_SEARCH_FIELD_ID } from '#lib/features/search/message-search.svelte.js';
import { openSettings } from '#lib/features/settings/settings-navigation.js';
import { streamerMode } from '#lib/privacy/streamer-mode.svelte.js';
import { restoredRoomPath } from '#lib/rooms/last-room.js';
import { findRoomByPathId, type RoomList } from '#lib/rooms/room-list.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import type { AppLayout } from '#lib/ui/app-layout.svelte.js';
import { cycleRegion, focusRegion } from '#lib/ui/shortcuts/focus-regions.js';
import {
  registerGlobalShortcuts,
  type ShortcutHandlers,
} from '#lib/ui/shortcuts/global-shortcuts.js';
import { paletteState, shortcutsHelpState } from '#lib/ui/shortcuts/palette-state.svelte.js';
import { unreadRoomAtOffset, unreadRoomsByPriority } from '#lib/ui/shortcuts/room-jump.js';
import { markRoomsRead } from '#lib/rooms/nav-rooms.js';
import { switchSpace } from './rail-destinations.js';
import { roomAtOffset, visibleRoomSection } from './visible-rooms.svelte.js';

interface AppShortcutContext {
  core: CoreClient;
  roomList: RoomList;
  callSession: CallSession;
  openRoomSearch: OpenRoomSearch;
  appLayout: AppLayout;
  openRoomId: () => string | null;
}

export function trackAppShortcuts({
  core,
  roomList,
  callSession,
  openRoomSearch,
  appLayout,
  openRoomId,
}: AppShortcutContext): void {
  const gotoWithComposerFocus = trackRouteFocus();

  function jumpToRoom(roomId: string | null | undefined): void {
    if (!roomId) return;
    const path = restoredRoomPath(
      roomList.rooms,
      roomId,
      visibleRoomSection(),
      preferences.showHome,
      (spaceId) => roomList.section(spaceId)?.descendants ?? []
    );
    void gotoWithComposerFocus(path);
  }

  function jumpToUnread(offset: 1 | -1): void {
    const { rooms, badgeUnreadFor } = roomList;
    jumpToRoom(unreadRoomAtOffset(rooms, openRoomId(), offset, badgeUnreadFor)?.room_id);
  }

  function searchMessages(): void {
    if (openRoomSearch.run()) return;
    if (page.url.pathname.startsWith(resolve('search'))) {
      document.getElementById(MESSAGE_SEARCH_FIELD_ID)?.focus();
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- contextSearchPath() resolves the route itself
    void goto(contextSearchPath(roomList.rooms, page.params.roomId, page.params.spaceId));
  }

  async function createRoom(): Promise<void> {
    const space = findRoomByPathId(roomList.rooms, page.params.spaceId) ?? null;
    const canAddChildren =
      space !== null &&
      (await core.rpc.members.permissions({ room_id: space.room_id }).then(
        (permissions) => permissions.can_manage_children,
        () => false
      ));
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- createRoomPath() resolves the route itself
    await goto(createRoomPath(roomList.rooms, space, canAddChildren));
  }

  const handlers: ShortcutHandlers = {
    'navigation.openRoomSearch': () => {
      paletteState.open = true;
    },
    'app.searchMessages': searchMessages,
    'app.openBookmarks': () => void goto(resolve('bookmarks')),
    'app.createRoom': () => void createRoom(),
    'app.toggleStreamerMode': () => {
      streamerMode.toggle();
    },
    'app.showShortcuts': () => {
      shortcutsHelpState.open = true;
    },
    'app.openSettings': () => {
      openSettings(appLayout.current);
    },
    'call.toggleMute': (event) => {
      if (event.repeat || callSession.desktopShortcutStatus === 'portal') return;
      if (callSession.mediaReady) void callSession.toggleMicrophone();
    },
    'call.pushToTalk': {
      press: () => void callSession.setTalking(true),
      release: () => void callSession.setTalking(false),
    },
    'call.toggleDeafen': (event) => {
      if (event.repeat || callSession.desktopShortcutStatus === 'portal') return;
      callSession.setDeafened(!callSession.deafened);
    },
    'call.toggleCamera': () => {
      if (callSession.mediaReady) {
        void callSession.setCameraEnabled(!callSession.transport.cameraEnabled);
      }
    },
    'call.toggleScreenShare': () => {
      if (callSession.mediaReady && callSession.canScreenShare) {
        void callSession.toggleScreenShare();
      }
    },
    'call.hangUp': () => void callSession.leave(),
    'navigation.previousRoom': () => {
      jumpToRoom(roomAtOffset(openRoomId(), -1));
    },
    'navigation.nextRoom': () => {
      jumpToRoom(roomAtOffset(openRoomId(), 1));
    },
    'navigation.previousSpace': () => {
      switchSpace(-1);
    },
    'navigation.nextSpace': () => {
      switchSpace(1);
    },
    'navigation.nextUnread': () => {
      const { rooms, badgeUnreadFor } = roomList;
      jumpToRoom(unreadRoomsByPriority(rooms, openRoomId(), badgeUnreadFor).at(0)?.room_id);
    },
    'navigation.cycleNextUnread': () => {
      jumpToUnread(1);
    },
    'navigation.cyclePreviousUnread': () => {
      jumpToUnread(-1);
    },
    'navigation.focusComposer': () => {
      focusRegion('composer');
    },
    'navigation.focusTimeline': () => {
      focusRegion('timeline');
    },
    'navigation.focusRoomList': () => {
      focusRegion('rooms');
    },
    'navigation.focusSpaces': () => {
      focusRegion('spaces');
    },
    'navigation.nextRegion': () => {
      cycleRegion(1);
    },
    'navigation.previousRegion': () => {
      cycleRegion(-1);
    },
    'room.markRead': () => {
      markRoomsRead([roomList.byId(openRoomId())], core.rpc.timeline);
    },
    'room.markAllRead': () => {
      markRoomsRead(roomList.rooms, core.rpc.timeline);
    },
    'room.close': () => {
      if (openRoomId()) backToRoomList();
    },
  };

  $effect(() =>
    registerGlobalShortcuts(
      handlers,
      (shortcut) => shortcut.category !== 'call' || callSession.active
    )
  );
}
