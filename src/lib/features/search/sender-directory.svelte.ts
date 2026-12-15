import { SvelteMap } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';

const DIRECTORY_LIMIT = 10;

export interface SenderIdentity {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}

export class SenderDirectory {
  #core: CoreClient;
  #found = new SvelteMap<string, SenderIdentity>();
  // Nothing renders from this; it only stops a term being looked up twice.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #searched = new Set<string>();

  constructor(core: CoreClient) {
    this.#core = core;
  }

  identity(userId: string): SenderIdentity {
    const profile = this.#core.profile(userId);
    if (profile) {
      return {
        userId,
        displayName: profile.display_name ?? userId,
        avatarUrl: profile.avatar_url,
      };
    }
    return this.#found.get(userId) ?? { userId, displayName: userId, avatarUrl: null };
  }

  known(): SenderIdentity[] {
    return [...this.#found.values()];
  }

  async lookup(term: string): Promise<boolean> {
    const folded = term.trim().toLocaleLowerCase();
    if (folded === '' || this.#searched.has(folded)) return false;
    this.#searched.add(folded);

    try {
      const { results } = await this.#core.rpc.account.searchUserDirectory({
        term: folded,
        limit: DIRECTORY_LIMIT,
      });
      const fresh = results.filter((entry) => !this.#found.has(entry.user_id));
      for (const entry of fresh) {
        this.#found.set(entry.user_id, {
          userId: entry.user_id,
          displayName: entry.display_name ?? entry.user_id,
          avatarUrl: entry.avatar_url,
        });
      }
      return fresh.length > 0;
    } catch (error) {
      console.debug('[sable search] the user directory lookup failed', error);
      return false;
    }
  }
}
