import type { CoreClient } from '#lib/core/client.svelte.js';

import type { PowerLevelTagMap } from './power-level-tags.js';

export class RoomPowerTags {
  current = $state.raw<PowerLevelTagMap | null>(null);

  constructor(core: Pick<CoreClient, 'rpc'>, roomId: () => string | null) {
    $effect(() => {
      const target = roomId();
      this.current = null;
      if (!target) return;
      let active = true;
      core.rpc.members
        .powerLevelTags({ room_id: target })
        .then((tags) => {
          if (active) this.current = tags;
        })
        .catch((error: unknown) => {
          console.debug('[sable room] power level tags unavailable', error);
          if (active) this.current = {};
        });
      return () => {
        active = false;
      };
    });
  }
}
