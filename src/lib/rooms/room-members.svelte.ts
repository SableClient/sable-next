import { untrack } from 'svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { MemberView } from '#src/generated/protocol';
import { sleep } from '#lib/sleep.js';

export const MEMBER_RETRY_DELAYS_MS = [2000, 5000, 15_000];

/** Each refresh reads every member from the store, so a burst of changes refreshes once. */
const MEMBER_REFRESH_DELAY_MS = 500;

export class RoomMemberLoader {
  members = $state.raw<MemberView[]>([]);
  loading = $state(false);
  roomId = $state<string | null>(null);

  private generation = 0;
  private refreshes = 0;

  constructor(
    private readonly core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>,
    target: () => string,
    active: () => boolean = () => true
  ) {
    $effect(() => {
      void target();
      this.generation += 1;
      this.members = [];
      this.loading = false;
      this.roomId = null;
    });

    $effect(() => {
      const roomId = target();
      if (!active()) return;
      untrack(() => void this.load(roomId));

      let timer: ReturnType<typeof setTimeout> | null = null;
      const refresh = () => {
        timer ??= setTimeout(() => {
          timer = null;
          void this.refresh(roomId);
        }, MEMBER_REFRESH_DELAY_MS);
      };
      const stop = core.subscribeEvents((event) => {
        if (event.type === 'nicknames_changed') {
          if (event.user_ids.some((id) => this.members.some((member) => member.user_id === id))) {
            refresh();
          }
        } else if (event.type === 'members_changed' && event.room_id === roomId) {
          if (event.member) this.upsert(roomId, event.member);
          else refresh();
        }
      });
      return () => {
        stop();
        if (timer !== null) clearTimeout(timer);
      };
    });
  }

  private list(roomId: string): Promise<MemberView[]> {
    return this.core.rpc.members.list({ room_id: roomId, memberships: [] });
  }

  async load(roomId: string): Promise<void> {
    if (this.loading || this.roomId === roomId) return;

    const generation = this.generation;
    this.roomId = roomId;
    this.loading = true;

    try {
      for (let attempt = 0; ; attempt += 1) {
        const last = attempt >= MEMBER_RETRY_DELAYS_MS.length;
        try {
          const members = await this.list(roomId);
          if (generation !== this.generation) return;
          if (members.length > 0 || last) {
            this.members = members;
            return;
          }
        } catch (error) {
          console.debug('[sable room] members unavailable', error);
          if (last) return;
        }
        await sleep(MEMBER_RETRY_DELAYS_MS[attempt]);
        if (generation !== this.generation) return;
      }
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  private async refresh(roomId: string): Promise<void> {
    if (this.roomId !== roomId) return;
    const generation = this.generation;
    const refresh = ++this.refreshes;
    try {
      const members = await this.list(roomId);
      if (generation === this.generation && refresh === this.refreshes) this.members = members;
    } catch (error) {
      console.debug('[sable room] members unavailable', error);
    }
  }

  upsert(roomId: string, member: MemberView): void {
    if (this.roomId !== roomId) return;
    const at = this.members.findIndex((known) => known.user_id === member.user_id);
    this.members =
      at === -1
        ? [...this.members, member]
        : this.members.map((known, index) => (index === at ? member : known));
  }

  setPowerLevel(roomId: string, userId: string, level: number): void {
    if (this.roomId !== roomId) return;
    this.members = this.members.map((member) =>
      member.user_id === userId ? { ...member, power_level: level } : member
    );
  }
}
