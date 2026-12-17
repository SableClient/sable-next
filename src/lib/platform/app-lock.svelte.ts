import { on } from 'svelte/events';

import type { AppLockGrace } from '#lib/settings/definitions.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

import {
  authenticateOwner,
  biometricAvailability,
  setAppLockCover,
  type BiometricAvailability,
  type OwnerAuthentication,
} from './app-lock.js';

const GRACE_MS: Record<AppLockGrace, number> = {
  immediate: 0,
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
};

export interface AppLockDeps {
  enabled: () => boolean;
  grace: () => AppLockGrace;
  now: () => number;
  authenticate: () => Promise<OwnerAuthentication>;
  disable: () => void;
}

export class AppLock {
  locked = $state(false);
  availability = $state<BiometricAvailability | null>(null);
  #hiddenAt: number | null = null;
  #prompting = false;
  readonly #deps: AppLockDeps;

  constructor(deps: AppLockDeps) {
    this.#deps = deps;
    this.locked = deps.enabled();
  }

  get unavailableReason(): string | undefined {
    if (this.availability === 'not-enrolled') return 'settings.appLockNotEnrolled';
    if (this.availability === 'unavailable') return 'settings.appLockUnavailable';
    return undefined;
  }

  hide(): void {
    if (!this.#deps.enabled() || this.locked || this.#prompting) return;
    this.#hiddenAt = this.#deps.now();
    if (GRACE_MS[this.#deps.grace()] === 0) this.locked = true;
  }

  show(): void {
    const hiddenAt = this.#hiddenAt;
    this.#hiddenAt = null;
    if (!this.#deps.enabled() || hiddenAt === null) return;
    const away = this.#deps.now() - hiddenAt;
    if (away < 0 || away >= GRACE_MS[this.#deps.grace()]) this.locked = true;
  }

  async unlock(): Promise<void> {
    if (!this.locked) return;
    const result = await this.#ask();
    if (result === 'denied') return;
    this.locked = false;
    this.#hiddenAt = null;
    if (result === 'unprotected') this.#deps.disable();
  }

  /** Turning the lock on proves the owner can pass it, or it would lock them out. */
  async confirmEnabled(): Promise<void> {
    if ((await this.#ask()) !== 'granted') this.#deps.disable();
  }

  async refreshAvailability(): Promise<void> {
    this.availability = await biometricAvailability();
  }

  track(): void {
    $effect(() => {
      const enabled = this.#deps.enabled();
      setAppLockCover(enabled);
      if (!enabled) this.locked = false;
    });
    $effect(() => {
      void this.refreshAvailability();
      return on(document, 'visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.hide();
        else this.show();
      });
    });
  }

  async #ask(): Promise<OwnerAuthentication> {
    if (this.#prompting) return 'denied';
    this.#prompting = true;
    try {
      return await this.#deps.authenticate();
    } finally {
      this.#prompting = false;
    }
  }
}

export const appLock = new AppLock({
  enabled: () => preferences.appLock,
  grace: () => preferences.appLockGrace,
  now: Date.now,
  authenticate: authenticateOwner,
  disable: () => {
    setPreference('appLock', false);
  },
});
