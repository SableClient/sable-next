import idleFavicon from '#lib/assets/favicon.png';
import highlightFavicon from '#lib/assets/res/svg/highlight.svg';
import unreadFavicon from '#lib/assets/res/svg/unread.svg';
import { faviconUrl } from '#lib/deployment/brand.js';
import { setUnreadBadge } from '#lib/platform/badge.js';
import { windowActivity } from '#lib/platform/window-activity.js';
import { HOME_SECTION } from '#lib/rooms/last-room.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import { hasUnread, NO_UNREAD } from '#lib/rooms/unread.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { type FaviconState, faviconState, setFavicon } from '#lib/ui/favicon.js';

export function trackUnreadIndicators(roomList: RoomList): void {
  const FAVICONS: Record<FaviconState, string> = {
    idle: faviconUrl() ?? idleFavicon,
    unread: unreadFavicon,
    highlight: highlightFavicon,
  };

  $effect(() => {
    void windowActivity.visible;
    void setUnreadBadge(roomList.appBadge);
  });

  $effect(() => {
    const unread = roomList.section(HOME_SECTION)?.unread ?? NO_UNREAD;
    const state = faviconState(
      hasUnread(unread),
      unread.highlight > 0,
      preferences.faviconForMentionsOnly
    );
    setFavicon(FAVICONS[state]);
  });
}
