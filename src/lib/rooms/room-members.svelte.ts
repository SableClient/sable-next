import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import type { MemberListChange, MemberView } from '#src/generated/protocol';

function applyChanges(
  members: readonly MemberView[],
  changes: readonly MemberListChange[]
): MemberView[] {
  let next = [...members];
  for (const change of changes) {
    if (change.op === 'reset') {
      next = [...change.members];
      continue;
    }
    const at = next.findIndex((known) => known.user_id === change.member.user_id);
    if (at === -1) next.push(change.member);
    else next[at] = change.member;
  }
  return next;
}

export class RoomMemberLoader {
  members = $state.raw<MemberView[]>([]);
  /** Until the core has the list, which for a room still syncing can take a while. */
  loading = $state(false);
  roomId = $state<string | null>(null);

  constructor(
    core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>,
    target: () => string,
    active: () => boolean = () => true
  ) {
    $effect(() => {
      const roomId = target();
      this.members = [];
      this.loading = false;
      this.roomId = null;
      if (!active()) return;

      this.roomId = roomId;
      this.loading = true;
      return openView(core, {
        open: () => core.rpc.members.subscribe({ room_id: roomId }),
        select: (event) =>
          event.type === 'member_list_diff'
            ? { subscription: event.subscription, diffs: event.changes }
            : null,
        opened: (opened, held) => {
          this.members = applyChanges(opened.members, held);
          this.loading = this.members.length === 0 && held.length === 0;
        },
        update: (changes) => {
          this.members = applyChanges(this.members, changes);
          this.loading = false;
        },
        failed: (error) => {
          console.debug('[sable room] members unavailable', error);
          this.loading = false;
        },
      });
    });
  }
}
