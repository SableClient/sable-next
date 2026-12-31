import type { RoomListItemView } from '#src/generated/protocol';
import { cursorAnchor, type CursorAnchor } from '#lib/ui/cursor-anchor.js';

import type { SidebarThread } from '#lib/rooms/thread-sidebar.svelte.js';

export type NavMenuTarget =
  | { kind: 'room'; room: RoomListItemView; parentSpaceId: string | null }
  | { kind: 'thread'; roomId: string; thread: SidebarThread };

type NavMenu =
  | (NavMenuTarget & { anchor: HTMLElement | CursorAnchor })
  | { kind: 'volume'; userId: string; name: string; anchor: HTMLElement }
  | { kind: 'participant'; userId: string; roomId: string; anchor: HTMLElement };

function sameTarget(menu: NavMenu, target: NavMenuTarget): boolean {
  if (menu.kind === 'room' && target.kind === 'room') {
    return menu.room.room_id === target.room.room_id;
  }
  return (
    menu.kind === 'thread' &&
    target.kind === 'thread' &&
    menu.roomId === target.roomId &&
    menu.thread.id === target.thread.id
  );
}

export class NavOverlays {
  menu = $state.raw<NavMenu | null>(null);
  menuOpen = $state(false);
  settingsRoomId = $state<string | null>(null);
  inviteRoomId = $state<string | null>(null);
  leaveRoomId = $state<string | null>(null);

  show(menu: NavMenu): void {
    this.menu = menu;
    this.menuOpen = true;
  }

  showAtCursor(event: MouseEvent, target: NavMenuTarget): void {
    event.preventDefault();
    event.stopPropagation();
    this.show({ ...target, anchor: cursorAnchor(event) });
  }

  openedByButton(target: NavMenuTarget): boolean {
    return (
      this.menuOpen &&
      this.menu !== null &&
      'focus' in this.menu.anchor &&
      sameTarget(this.menu, target)
    );
  }

  toggle(trigger: HTMLElement, target: NavMenuTarget): void {
    if (this.openedByButton(target) && this.menu?.anchor === trigger) this.menuOpen = false;
    else this.show({ ...target, anchor: trigger });
  }
}
