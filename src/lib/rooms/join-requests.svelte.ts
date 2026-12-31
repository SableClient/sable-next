import { createContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import type {
  JoinRequestRoomView,
  JoinRequestsView,
  MemberView,
  RoomListItemView,
  RoomPermissionsView,
} from '#src/generated/protocol';

import type { RoomList } from './room-list.svelte.js';

export interface JoinRequest {
  room: RoomListItemView;
  member: MemberView;
  permissions: RoomPermissionsView;
}

export function joinRequestKey({ room, member }: JoinRequest): string {
  return `${room.room_id}/${member.user_id}/${member.member_ts ?? ''}`;
}

export function canApprove(request: JoinRequest): boolean {
  return request.permissions.can_invite;
}

export function canDeny({ member, permissions }: JoinRequest): boolean {
  return permissions.can_kick && member.power_level < permissions.own_power_level;
}

type JoinRequestsCore = Pick<CoreClient, 'rpc' | 'status' | 'accountRevision' | 'subscribeEvents'>;

/** Pending knocks in every room where this user can answer them. */
export class JoinRequests {
  #groups = $state.raw<JoinRequestRoomView[]>([]);
  #answered = new SvelteSet<string>();
  #dismissed = new SvelteSet<string>();
  #close: (() => void) | undefined;
  #core: JoinRequestsCore;
  #roomList: Pick<RoomList, 'rooms' | 'byId'>;
  loading = $state(true);
  failed = $state(false);
  actionFailed = $state(false);
  busy = $state(false);

  readonly pending: JoinRequest[] = $derived.by(() => {
    const { rooms } = this.#roomList;
    // Usually no groups, so look rooms up by id instead of walking the whole list.
    return this.#groups
      .flatMap((group) => {
        const room = this.#roomList.byId(group.room_id);
        if (!room) return [];
        const order = rooms.indexOf(room);
        return group.members.map((member) => ({
          request: { room, member, permissions: group.permissions },
          order,
        }));
      })
      .filter(({ request }) => !this.#answered.has(joinRequestKey(request)))
      .sort(
        (left, right) =>
          (right.request.member.member_ts ?? 0) - (left.request.member.member_ts ?? 0) ||
          left.order - right.order
      )
      .map(({ request }) => request);
  });

  constructor(core: JoinRequestsCore, roomList: Pick<RoomList, 'rooms' | 'byId'>) {
    this.#core = core;
    this.#roomList = roomList;
    $effect(() => {
      void core.accountRevision;
      if (core.status !== 'ready') return;
      this.load();
      return () => this.#close?.();
    });
  }

  forRoom(roomId: string): JoinRequest[] {
    return this.pending.filter((request) => request.room.room_id === roomId);
  }

  /** Requests in the room that arrived since the user last dismissed its card. */
  unseen(roomId: string): JoinRequest[] {
    return this.forRoom(roomId).filter((request) => !this.#dismissed.has(joinRequestKey(request)));
  }

  dismiss(roomId: string): void {
    for (const request of this.forRoom(roomId)) this.#dismissed.add(joinRequestKey(request));
  }

  load(): void {
    this.#close?.();
    this.loading = true;
    this.failed = false;
    this.#close = openView(this.#core, {
      open: () => this.#core.rpc.members.subscribeJoinRequests({}),
      select: (event) =>
        event.type === 'join_requests_view_changed'
          ? { subscription: event.subscription, diffs: [event.requests] }
          : null,
      opened: ({ requests }, held) => {
        this.loading = false;
        this.#show(held.at(-1) ?? requests);
      },
      update: (changes) => {
        this.#show(changes[changes.length - 1]);
      },
      failed: (error) => {
        console.warn('[sable] join requests unavailable', error);
        this.loading = false;
        this.failed = true;
        this.#groups = [];
      },
    });
  }

  #show(requests: JoinRequestsView): void {
    this.#groups = requests.rooms;
    this.failed = requests.failed;
  }

  async answer(request: JoinRequest, approve: boolean): Promise<void> {
    if (this.busy) return;
    const { room, member } = request;
    this.busy = true;
    this.actionFailed = false;
    try {
      if (approve) {
        await this.#core.rpc.rooms.invite({ room_id: room.room_id, user_id: member.user_id });
      } else {
        await this.#core.rpc.members.denyKnock({ room_id: room.room_id, user_id: member.user_id });
      }
      this.#answered.add(joinRequestKey(request));
    } catch (error) {
      console.warn('[sable] answering join request failed', error);
      this.actionFailed = true;
    } finally {
      this.busy = false;
    }
  }
}

const [useShared, provideJoinRequests, hasShared] = createContext<JoinRequests>();

export { provideJoinRequests };

export function useJoinRequests(
  core: JoinRequestsCore,
  roomList: Pick<RoomList, 'rooms' | 'byId'>
) {
  return hasShared() ? useShared() : new JoinRequests(core, roomList);
}
