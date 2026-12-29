import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
import { afterOverlayPops, overlayBackDepth } from '#lib/platform/overlay-back.svelte.js';
import { supportsKeyboardShortcuts } from '#lib/platform/os.js';
import { resolve } from '$app/paths';
import { page } from '$app/state';

import type { RoomListItemView } from '#src/generated/protocol';

import {
  findRoomByPathId,
  roomPathParam,
  roomPathParamFromId,
} from '#lib/rooms/room-list.svelte.js';
import { isEditableTarget } from '#lib/ui/shortcuts/binding.js';
import { matchesAppLayout } from '#lib/ui/app-layout.svelte.js';
import { focusRegion } from '#lib/ui/shortcuts/focus-regions.js';

let enteredFrom: string | null = null;

export function trackRoomEntry(): void {
  afterNavigate((navigation) => {
    const wentBack = navigation.type === 'popstate' && navigation.delta < 0;
    enteredFrom = wentBack ? null : (navigation.from?.url.pathname ?? null);
  });
}

function roomListPath(): string {
  if (page.url.pathname.startsWith('/home/')) return resolve('/(app)/home');
  if (page.url.pathname.startsWith('/direct/')) return resolve('direct');
  if (page.url.pathname.startsWith('/space/') && page.params.spaceId) {
    const spaceId = roomPathParamFromId(page.params.spaceId);
    return matchesAppLayout()
      ? resolve('/(app)/space/[spaceId]/lobby', { spaceId })
      : resolve('/(app)/space/[spaceId]', { spaceId });
  }
  return resolve('/(app)/rooms');
}

export async function leaveRoomView(): Promise<void> {
  await afterOverlayPops();
  const target = roomListPath();
  if (enteredFrom === target) {
    enteredFrom = null;
    history.back();
    return;
  }
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomListPath() resolves the route itself
  await goto(target);
}

export function backToRoomList(): void {
  if (page.state.roomBack) {
    history.back();
    return;
  }
  if (matchesAppLayout()) {
    void leaveRoomView();
    return;
  }
  setMobileDrawerOpen(true);
}

export function revealRoomListOnBack(): boolean {
  const revealable =
    !matchesAppLayout() &&
    ROOM_PATH.test(page.url.pathname) &&
    overlayBackDepth(page.state) === 0 &&
    !page.state.settings &&
    page.state.mobileDrawer !== 'open';
  if (revealable) setMobileDrawerOpen(true);
  return revealable;
}

export function setMobileDrawerOpen(open: boolean): void {
  if (open && page.state.mobileDrawerBack && page.state.mobileDrawer !== 'open') {
    history.back();
    return;
  }
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- shallow state on the current URL
  void goto('', {
    shallow: true,
    replace: open,
    state: { ...page.state, mobileDrawer: open ? 'open' : 'closed', mobileDrawerBack: !open },
    persistState: true,
  });
}

const TREE_REGIONS = '[data-focus-region="rooms"], [data-focus-region="spaces"]';

const ROOM_PATH =
  /^\/(?:(?:home|rooms|direct)\/[^/]+|space\/[^/]+\/(?!lobby$|create-room$|create-space$|rules$)[^/]+)$/;

const LIST_PATH = /^\/(?:home|rooms|direct|space\/[^/]+)$/;

export const MOBILE_TAB_PATHS = new Set(['/navigate', '/inbox', '/profile', '/alerts']);

const COMPOSER_REGION = '[data-focus-region="composer"]';
const ROOM_HEADING = '[data-room-heading]';
const HEADING_ATTEMPTS = 10;

export function trackRouteFocus(): (href: string) => Promise<void> {
  let origin: Element | null = null;
  let composerObserver: MutationObserver | undefined;
  let composerNavigation: { href: string } | undefined;
  beforeNavigate(() => {
    composerObserver?.disconnect();
    origin = document.activeElement;
  });
  afterNavigate((navigation) => {
    const from = origin;
    origin = null;
    const fromTree = from?.isConnected && from.closest(TREE_REGIONS);
    const to = navigation.to?.url;
    let attempts = HEADING_ATTEMPTS;
    const focusHeading = () => {
      if (document.activeElement !== document.body) return;
      const heading = document.querySelector<HTMLElement>(ROOM_HEADING);
      if (heading) heading.focus({ preventScroll: true });
      else if (--attempts > 0) requestAnimationFrame(focusHeading);
    };
    const shortcut = navigation.type === 'goto' && to?.href === composerNavigation?.href;
    if (
      to &&
      ROOM_PATH.test(to.pathname) &&
      (fromTree || shortcut) &&
      matchesAppLayout() &&
      supportsKeyboardShortcuts()
    ) {
      const focusComposer = () => {
        const active = document.activeElement;
        const movedOn =
          active !== document.body && active !== from && !active?.matches(ROOM_HEADING);
        if (movedOn || focusRegion('composer')) {
          composerObserver?.disconnect();
          return true;
        }
        return false;
      };
      if (!focusComposer()) {
        composerObserver = new MutationObserver(focusComposer);
        composerObserver.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['contenteditable'],
        });
        // Read-only and upgraded rooms never get a composer.
        focusHeading();
      }
      return;
    }
    if (fromTree) {
      if (document.activeElement === document.body && from instanceof HTMLElement) from.focus();
      return;
    }
    if (
      from instanceof HTMLElement &&
      !from.closest('[role="dialog"]') &&
      (isEditableTarget(from) || from.closest(COMPOSER_REGION))
    ) {
      return;
    }
    if (!to || !ROOM_PATH.test(to.pathname)) return;
    focusHeading();
  });

  return async (href) => {
    const request = { href: new URL(href, page.url.href).href };
    composerNavigation = request;
    try {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass a resolved href
      await goto(href);
    } finally {
      if (composerNavigation === request) composerNavigation = undefined;
    }
  };
}

export function isRoomSwitch(href: string): boolean {
  const target = new URL(href, page.url.href).pathname;
  return (
    page.params.roomId !== undefined &&
    target !== page.url.pathname &&
    ROOM_PATH.test(target) &&
    !matchesAppLayout()
  );
}

export async function dropSearchParams(
  names: readonly string[],
  state: App.PageState = page.state
): Promise<void> {
  const url = new URL(page.url.href);
  for (const name of names) url.searchParams.delete(name);
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current, already resolved URL
  await goto(url, {
    replace: true,
    reset: false,
    state,
    persistState: page.state.mobileDrawer !== undefined,
  });
}

function withoutThread(url: URL): string {
  const clean = new URL(url.href);
  clean.searchParams.delete('thread');
  return `${clean.pathname}${clean.search}${clean.hash}`;
}

function revealMobileRoom(href: string, hasThread: boolean): void {
  if (!hasThread) {
    setMobileDrawerOpen(false);
    return;
  }
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass a resolved href
  void goto(href, {
    replace: false,
    reset: false,
    state: { ...page.state, mobileDrawer: 'closed', mobileDrawerBack: true },
    persistState: true,
  });
}

export function goToPage(href: string): void {
  const url = new URL(href, page.url.href);
  const target = url.pathname;
  const mobile = !matchesAppLayout();
  const hasThread = url.searchParams.has('thread');
  if (target === page.url.pathname && mobile) {
    if (page.url.searchParams.has('thread')) {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- withoutThread() preserves the resolved route
      void goto(withoutThread(url), {
        replace: true,
        state: { ...page.state },
        persistState: true,
      }).then(() => {
        if (page.url.pathname === target) revealMobileRoom(href, hasThread);
      });
    } else {
      revealMobileRoom(href, hasThread);
    }
    return;
  }
  if (mobile) {
    const onTab = MOBILE_TAB_PATHS.has(page.url.pathname);
    if (MOBILE_TAB_PATHS.has(target)) {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass a resolved href
      void goto(href, {
        replace: onTab,
        state: { tabBack: onTab ? page.state.tabBack : true },
        persistState: true,
      });
      return;
    }
    if (LIST_PATH.test(target) && (onTab || LIST_PATH.test(page.url.pathname))) {
      if (onTab && page.state.tabBack) history.back();
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass a resolved href
      else void goto(href, { replace: true, state: {}, persistState: true });
      return;
    }
  }
  const roomSwitch = isRoomSwitch(href);
  const fromList = page.state.mobileDrawer === 'open' || LIST_PATH.test(page.url.pathname);
  if (roomSwitch || (mobile && ROOM_PATH.test(target) && fromList)) {
    // The list entry must hold the open room, or Back reloads the previous one under the drawer.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass a resolved href
    void goto(hasThread ? withoutThread(url) : href, {
      replace: roomSwitch,
      state: { mobileDrawer: 'open' },
      persistState: true,
    }).then(() => {
      if (page.url.pathname === target) revealMobileRoom(href, hasThread);
    });
    return;
  }
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass a resolved href
  void goto(href, { replace: false, state: {}, persistState: true });
}

export function scopedSearchQuery(
  operator: 'in' | 'space',
  room: RoomListItemView | undefined,
  roomId: string
): string {
  const label = room?.canonical_alias ?? room?.name ?? roomId;
  const scope = label.includes(' ') ? `"${label}"` : label;
  return `${operator}:${scope} `;
}

export function scopedSearchPath(
  operator: 'in' | 'space',
  room: RoomListItemView | undefined,
  roomId: string
): string {
  return `${resolve('/(app)/search')}?q=${encodeURIComponent(scopedSearchQuery(operator, room, roomId))}`;
}

export function contextSearchPath(
  rooms: readonly RoomListItemView[],
  roomPathId: string | undefined,
  spacePathId: string | undefined
): string {
  const room = findRoomByPathId(rooms, roomPathId);
  if (room) return scopedSearchPath('in', room, room.room_id);
  const space = findRoomByPathId(rooms, spacePathId);
  if (space) return scopedSearchPath('space', space, space.room_id);
  return resolve('/(app)/search');
}

export function searchInRoom(room: RoomListItemView | undefined, roomId: string): void {
  const target = scopedSearchPath('in', room, roomId);

  // eslint-disable-next-line svelte/no-navigation-without-resolve -- scopedSearchPath() resolves the route itself
  goto(target, { state: { roomBack: true } }).catch((error: unknown) => {
    console.debug('[sable room] search navigation failed', error);
  });
}

export function createRoomPath(
  rooms: readonly RoomListItemView[],
  space: RoomListItemView | null,
  canAddChildren: boolean
): string {
  return space === null || !canAddChildren
    ? resolve('create-room')
    : resolve('/(app)/space/[spaceId]/create-room', { spaceId: roomPathParam(space, rooms) });
}
