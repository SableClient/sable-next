import type { SyncStatus } from '#src/generated/protocol';
import {
  androidLocalNetworkUnasked,
  browserGatesCoreNetwork,
  declineAndroidLocalNetwork,
  isLocalNetworkHost,
  localNetworkDenied,
  requestAndroidLocalNetwork,
} from '#lib/platform/local-network.js';
import { sleep } from '#lib/sleep.js';

import type { CoreClient } from './client.svelte.js';
import { grantLocalNetworkAccess, homeserverUrl } from './homeserver.js';

const SETTLED_MS = 30_000;
const CONFIRM_MS = 5000;
const REPEATS = 3;

export class LocalNetwork {
  blocked = $state<string | null>(null);
  /** The homeserver an Android user can let Sable look for on the local network. */
  offer = $state<string | null>(null);
  #clearTimer: ReturnType<typeof setTimeout> | null = null;
  #offlineSpell = 0;
  #reachableOfflineSpells: number[] = [];
  #pageProbe: { spell: number; reachable: Promise<boolean> } | null = null;

  constructor(private readonly core: Pick<CoreClient, 'accountRevision' | 'session' | 'sync'>) {}

  update(status: SyncStatus): void {
    if (status.state !== 'offline') {
      this.#offlineSpell += 1;
      this.offer = null;
      if (this.blocked !== null) {
        this.#clearTimer ??= setTimeout(() => {
          this.#clearTimer = null;
          this.blocked = null;
        }, SETTLED_MS);
      }
      return;
    }
    this.#cancelClear();
    if (browserGatesCoreNetwork()) void this.#check();
    else if (navigator.onLine) void this.#makeOffer();
  }

  async allow(): Promise<void> {
    this.offer = null;
    await requestAndroidLocalNetwork();
  }

  decline(): void {
    this.offer = null;
    declineAndroidLocalNetwork();
  }

  reset(): void {
    this.#cancelClear();
    this.blocked = null;
    this.offer = null;
    this.#reachableOfflineSpells = [];
    this.#pageProbe = null;
  }

  async #makeOffer(): Promise<void> {
    const session = this.core.session;
    if (!session) return;
    const revision = this.core.accountRevision;
    if (!(await androidLocalNetworkUnasked())) return;
    if (revision !== this.core.accountRevision || this.core.sync?.state !== 'offline') return;
    this.offer = homeserverUrl(session.homeserver).hostname;
  }

  async #check(): Promise<void> {
    const session = this.core.session;
    if (!session) return;
    const host = homeserverUrl(session.homeserver).hostname;
    if (!isLocalNetworkHost(host)) return;
    const revision = this.core.accountRevision;
    const spell = this.#offlineSpell;
    const blocked =
      (await this.#probe(session.homeserver, spell)) ||
      (navigator.onLine && (await localNetworkDenied()));
    if (!blocked) return;
    const now = Date.now();
    this.#reachableOfflineSpells = this.#reachableOfflineSpells
      .filter((at) => now - at < SETTLED_MS)
      .concat(now);
    if (this.#reachableOfflineSpells.length < REPEATS) {
      await sleep(CONFIRM_MS);
    }
    if (
      revision !== this.core.accountRevision ||
      spell !== this.#offlineSpell ||
      this.core.sync?.state !== 'offline'
    ) {
      return;
    }
    this.blocked = host;
  }

  #probe(homeserver: string, spell: number): Promise<boolean> {
    if (this.#pageProbe?.spell !== spell) {
      this.#pageProbe = { spell, reachable: grantLocalNetworkAccess(homeserver) };
    }
    return this.#pageProbe.reachable;
  }

  #cancelClear(): void {
    if (this.#clearTimer !== null) clearTimeout(this.#clearTimer);
    this.#clearTimer = null;
  }
}
