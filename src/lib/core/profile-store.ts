import QuickLRU from 'quick-lru';
import { createSubscriber } from 'svelte/reactivity';

import type { ProfileView } from '#src/generated/protocol';
import { isCoreError } from '../../transport';

const MAX_PROFILES = 2000;
const FRESH_MS = 30 * 60_000;
const SHOWN_MAX_AGE_MS = 2 * 60_000;
const LOOKUP_DELAY_MS = 300;
const RETRY_DELAYS_MS = [3000, 10_000, 30_000];
const CHANGE_NOTIFY_MS = 500;

interface ProfileLookup {
  max_age_ms?: number;
  urgent?: boolean;
}

interface ProfileWatcher {
  subscribe: () => void;
  update: () => void;
  reload: () => void;
}

export class ProfileStore {
  private readonly profiles = new QuickLRU<string, { profile: ProfileView; staleAt: number }>({
    maxSize: MAX_PROFILES,
  });
  private readonly requests = new Map<string, Promise<ProfileView>>();
  private readonly failed = new Set<string>();
  private readonly watchers = new Map<string, ProfileWatcher>();
  private readonly changeListeners = new Set<(userId: string) => void>();
  private readonly changed = new Set<string>();
  private changeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly fetchProfile: (userId: string, lookup: ProfileLookup) => Promise<ProfileView>
  ) {}

  clear(): void {
    this.profiles.clear();
    this.requests.clear();
    this.failed.clear();
    this.changed.clear();
    if (this.changeTimer !== null) clearTimeout(this.changeTimer);
    this.changeTimer = null;
  }

  accountChanged(signedIn: boolean): void {
    for (const watcher of this.watchers.values()) {
      if (signedIn) watcher.reload();
      watcher.update();
    }
  }

  retryFailed(own: string | undefined): void {
    const retry = new Set(this.failed);
    if (own && !this.profiles.has(own) && !this.requests.has(own)) retry.add(own);
    for (const userId of retry) this.invalidate(userId);
  }

  watched(userId: string | null | undefined): ProfileView | null {
    if (!userId) return null;
    let watcher = this.watchers.get(userId);
    if (!watcher) {
      const created: ProfileWatcher = {
        subscribe: () => {},
        update: () => {},
        reload: () => {},
      };
      created.subscribe = createSubscriber((update) => {
        created.update = update;
        const stop = this.watch(userId, created);
        return () => {
          stop();
          if (this.watchers.get(userId) === created) this.watchers.delete(userId);
        };
      });
      this.watchers.set(userId, created);
      watcher = created;
    }
    watcher.subscribe();
    return this.profiles.get(userId)?.profile ?? null;
  }

  private watch(userId: string, watcher: ProfileWatcher): () => void {
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let run = 0;
    const stop = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      run += 1;
    };
    const fetchProfile = () => {
      timer = null;
      const current = run;
      this.load(userId).catch((error: unknown) => {
        if (current !== run) return;
        console.debug('[sable profile] profile unavailable', userId, error);
        if (attempt >= RETRY_DELAYS_MS.length || isCoreError(error, 'not_found')) return;
        timer = setTimeout(fetchProfile, RETRY_DELAYS_MS[attempt++]);
      });
    };
    watcher.reload = () => {
      stop();
      attempt = 0;
      timer = setTimeout(fetchProfile, LOOKUP_DELAY_MS);
    };
    if ((this.profiles.get(userId)?.staleAt ?? 0) <= Date.now()) watcher.reload();
    return () => {
      stop();
      watcher.reload = () => {};
    };
  }

  shown(userId: string, urgent: boolean): Promise<ProfileView> {
    return this.load(userId, { max_age_ms: SHOWN_MAX_AGE_MS, urgent });
  }

  async load(userId: string, lookup: ProfileLookup = {}): Promise<ProfileView> {
    const request = this.fetchProfile(userId, lookup);
    this.requests.set(userId, request);
    const isLatest = () => this.requests.get(userId) === request;
    try {
      const profile = await request;
      if (isLatest()) {
        this.failed.delete(userId);
        this.profiles.set(userId, { profile, staleAt: Date.now() + FRESH_MS });
        this.watchers.get(userId)?.update();
      }
      return profile;
    } catch (error) {
      if (isLatest() && !isCoreError(error, 'not_found')) this.failed.add(userId);
      throw error;
    } finally {
      if (isLatest()) this.requests.delete(userId);
    }
  }

  onChanged(listener: (userId: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  refresh(userId: string): Promise<ProfileView> {
    this.invalidate(userId);
    return this.load(userId, { max_age_ms: 0, urgent: true });
  }

  invalidate(userId: string): void {
    const known = this.profiles.get(userId);
    if (known) known.staleAt = 0;
    this.failed.delete(userId);
    this.requests.delete(userId);
    this.changed.add(userId);
    this.changeTimer ??= setTimeout(() => {
      this.changeTimer = null;
      const changed = [...this.changed];
      this.changed.clear();
      for (const id of changed) {
        this.watchers.get(id)?.reload();
        for (const listener of this.changeListeners) listener(id);
      }
    }, CHANGE_NOTIFY_MS);
  }
}
