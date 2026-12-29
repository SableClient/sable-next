import type { PerMessageProfileView, ProfileView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';

export class MemberProfile {
  open = $state(false);
  userId = $state<string | null>(null);
  anchor = $state<HTMLElement | null>(null);
  pmp = $state<PerMessageProfileView | null>(null);
  #failed = $state(false);
  #request = 0;

  constructor(private readonly core: Pick<CoreClient, 'profile' | 'shownProfile'>) {}

  get profile(): ProfileView | null {
    return this.core.profile(this.userId);
  }

  get failed(): boolean {
    return this.#failed && this.profile === null;
  }

  close(): void {
    this.#request += 1;
    this.open = false;
    this.userId = null;
    this.anchor = null;
    this.#failed = false;
  }

  async show(
    userId: string,
    anchor: HTMLElement,
    pmp: PerMessageProfileView | null = null
  ): Promise<void> {
    const request = ++this.#request;
    this.userId = userId;
    this.anchor = anchor;
    this.open = true;
    this.pmp = pmp;
    this.#failed = false;
    try {
      await this.core.shownProfile(userId, true);
    } catch (error) {
      console.warn('[sable profile] loading profile failed', error);
      if (request === this.#request) this.#failed = true;
    }
  }
}
