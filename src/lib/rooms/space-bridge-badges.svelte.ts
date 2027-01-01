import type { CoreClient } from '#lib/core/client.svelte.js';
import { openLatest } from '#lib/core/view-subscription.js';

export const SPACE_BRIDGE_BADGES_EVENT = 'moe.sable.space.bridge_badges';

export class SpaceBridgeBadges {
  hidden = $state(false);

  follow(core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>, spaceId: () => string | null): void {
    $effect(() => {
      const target = spaceId();
      this.hidden = false;
      if (!target) return;
      return openLatest(core, {
        open: () => core.rpc.room_state.subscribeBridgeBadges({ room_id: target }),
        select: (event) => (event.type === 'space_bridge_badges_view' ? event : null),
        show: ({ hidden }) => {
          this.hidden = hidden;
        },
        failed: (error) => {
          console.debug('[sable room] space bridge badge setting unavailable', error);
        },
      });
    });
  }
}

export async function setSpaceHidesBridgeBadges(
  core: CoreClient,
  spaceId: string,
  hidden: boolean
): Promise<void> {
  await core.rpc.room_state.sendEvent({
    room_id: spaceId,
    event_type: SPACE_BRIDGE_BADGES_EVENT,
    state_key: '',
    content: { hidden },
  });
}
