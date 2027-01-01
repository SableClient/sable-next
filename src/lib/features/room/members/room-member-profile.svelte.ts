import type { PerMessageProfileView } from '#src/generated/protocol';
import { goto } from '$app/navigation';
import { page } from '$app/state';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
import { splitVia } from '#lib/rooms/join-address.js';
import { matrixLinkAction, type MatrixLink } from '#lib/rooms/matrix-link.js';
import { jumpRoomPath, matrixLinkPath } from '#lib/rooms/permalink.js';
import { roomPathParamFromId, type RoomList } from '#lib/rooms/room-list.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { matchesAppLayout } from '#lib/ui/app-layout.svelte.js';

import { MemberProfile } from './member-profile.svelte.js';

export class RoomMemberProfile extends MemberProfile {
  constructor(
    core: Pick<CoreClient, 'profile' | 'shownProfile'>,
    private readonly roomList: Pick<RoomList, 'rooms'>,
    private readonly onJump?: (eventId: string) => void
  ) {
    super(core);
  }

  openProfile = (userId: string, anchor: HTMLElement, pmp?: PerMessageProfileView | null): void => {
    void this.show(userId, anchor, pmp);
  };

  openLink = (link: MatrixLink, anchor: HTMLAnchorElement): void => {
    if (matrixLinkAction(anchor.href, link) !== null) {
      const target = matrixLinkPath(anchor.href);
      if (target !== null) {
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- matrixLinkPath resolves the permalink route
        void afterOverlayPops().then(() => goto(target));
      }
      return;
    }
    if (link.kind === 'user') {
      this.openProfile(link.user_id, anchor);
      return;
    }

    // The href carries `?via=` inside the fragment, which the parsed link drops.
    const { via } = splitVia(anchor.href);
    const fromHome = preferences.showHome && (page.route.id?.startsWith('/(app)/home') ?? false);
    const target = jumpRoomPath(
      this.roomList.rooms,
      link.room_id,
      fromHome,
      link.kind === 'event' ? link.event_id : null,
      via,
      page.params.spaceId ? roomPathParamFromId(page.params.spaceId) : null
    );
    if (
      this.onJump &&
      link.kind === 'event' &&
      target === `${page.url.pathname}${page.url.search}`
    ) {
      this.onJump(link.event_id);
      return;
    }
    void afterOverlayPops().then(() =>
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- jumpRoomPath() resolves the route itself
      goto(target, {
        replace: !matchesAppLayout() && target.split('?')[0] === page.url.pathname,
      })
    );
  };

  openCardLink = (link: MatrixLink, anchor: HTMLAnchorElement): void => {
    if (link.kind === 'user' && this.anchor && matrixLinkAction(anchor.href, link) === null) {
      this.openProfile(link.user_id, this.anchor);
      return;
    }
    this.openLink(link, anchor);
  };

  openMainAccount = (): void => {
    if (this.userId && this.anchor) this.openProfile(this.userId, this.anchor);
  };
}
