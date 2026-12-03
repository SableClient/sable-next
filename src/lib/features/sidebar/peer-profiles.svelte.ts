import { SvelteMap } from 'svelte/reactivity';

import type { ProfileView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { SHOWN_PROFILE_MAX_AGE_MS } from '#lib/profile/user-profile.svelte.js';

export class PeerProfiles {
  #core: CoreClient;
  #profiles = new SvelteMap<string, ProfileView | null>();

  constructor(core: CoreClient) {
    this.#core = core;
  }

  get(userId: string): ProfileView | null | undefined {
    return this.#profiles.get(userId);
  }

  request(userId: string): void {
    if (this.#profiles.has(userId)) return;
    this.#profiles.set(userId, null);
    this.#keep(userId, this.#core.userProfile(userId));
  }

  refresh(userId: string): void {
    this.#keep(
      userId,
      this.#core.userProfile(userId, false, { maxAgeMs: SHOWN_PROFILE_MAX_AGE_MS })
    );
  }

  #keep(userId: string, lookup: Promise<ProfileView>): void {
    void lookup.then(
      (profile) => {
        this.#profiles.set(userId, profile);
      },
      (error: unknown) => {
        console.debug('[sable nav] peer profile unavailable', error);
      }
    );
  }
}
