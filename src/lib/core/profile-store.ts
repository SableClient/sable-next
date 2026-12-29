import QuickLRU from 'quick-lru';
import { createSubscriber } from 'svelte/reactivity';

import type { ProfileView } from '#src/generated/protocol';
import { sleep } from '#lib/sleep.js';
import { CoreError, isCoreError } from '../../transport';

const profileCacheFreshMs = 30 * 60 * 1000;
const profileFailureRetryMs = 60 * 1000;
const MAX_PROFILE_CACHE_ENTRIES = 2000;
const MAX_PROFILE_LOOKUPS = 24;
const PROFILE_RATE_LIMIT_PAUSE_MS = 1000;
const PROFILE_CHANGE_NOTIFY_MS = 500;
const PROFILE_RETRY_AFTER_CAP_MS = 30_000;
const PROFILE_LOOKUP_DELAY_MS = 300;
const PROFILE_RETRY_DELAYS_MS = [3000, 10_000, 30_000];
const SHOWN_PROFILE_MAX_AGE_MS = 2 * 60_000;

interface ProfileWatcher {
  subscribe: () => void;
  update: () => void;
  reload: () => void;
}

export class ProfileStore {
  private readonly cache = new QuickLRU<
    string,
    { accountId: string | null; profile: ProfileView; fetchedAt: number }
  >({ maxSize: MAX_PROFILE_CACHE_ENTRIES });
  private readonly requests = new Map<
    string,
    {
      accountId: string | null;
      request: Promise<ProfileView>;
      waiters: number;
      cancel: () => void;
    }
  >();
  private readonly failures = new QuickLRU<string, { accountId: string | null; error: unknown }>({
    maxSize: MAX_PROFILE_CACHE_ENTRIES,
    maxAge: profileFailureRetryMs,
  });
  private readonly watchers = new Map<string, ProfileWatcher>();
  private readonly changeListeners = new Set<(userId: string) => void>();
  private readonly changed = new Set<string>();
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private lookups = 0;
  private readonly lookupQueue: {
    resolve: () => void;
    reject: (reason: unknown) => void;
  }[] = [];
  private resumeAt = 0;

  constructor(
    private readonly accountId: () => string | null,
    private readonly fetchProfile: (userId: string) => Promise<ProfileView>
  ) {}

  clear(): void {
    this.cache.clear();
    this.requests.clear();
    this.failures.clear();
    this.changed.clear();
    if (this.changeTimer !== null) clearTimeout(this.changeTimer);
    this.changeTimer = null;
  }

  accountChanged(): void {
    for (const watcher of this.watchers.values()) {
      if (this.accountId() !== null) watcher.reload();
      watcher.update();
    }
  }

  retryFailed(own: string | undefined): void {
    const retry = [...this.failures.entries()]
      .filter(([, failure]) => !isCoreError(failure.error, 'not_found'))
      .map(([userId]) => userId);
    if (own && this.cached(own, true) === null && !this.requests.has(own)) retry.push(own);
    for (const userId of retry) this.invalidate(userId);
  }

  cached(userId: string, allowStale = false): ProfileView | null {
    const cached = this.cache.get(userId);
    return cached?.accountId === this.accountId() &&
      (allowStale || cached.fetchedAt + profileCacheFreshMs > Date.now())
      ? cached.profile
      : null;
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
    return this.cached(userId, true);
  }

  shown(userId: string, urgent = false): Promise<ProfileView> {
    return this.load(userId, urgent, { maxAgeMs: SHOWN_PROFILE_MAX_AGE_MS });
  }

  private watch(userId: string, watcher: ProfileWatcher): () => void {
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lookup: AbortController | null = null;
    const stop = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      lookup?.abort();
      lookup = null;
    };
    const fetchProfile = () => {
      timer = null;
      const controller = (lookup = new AbortController());
      this.load(userId, false, { signal: controller.signal }).then(
        () => {
          attempt = 0;
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          console.debug('[sable profile] profile unavailable', userId, error);
          if (attempt >= PROFILE_RETRY_DELAYS_MS.length || isCoreError(error, 'not_found')) return;
          timer = setTimeout(() => {
            this.forgetFailure(userId);
            fetchProfile();
          }, PROFILE_RETRY_DELAYS_MS[attempt++]);
        }
      );
    };
    watcher.reload = () => {
      stop();
      attempt = 0;
      timer = setTimeout(fetchProfile, PROFILE_LOOKUP_DELAY_MS);
    };
    if (this.cached(userId) === null) watcher.reload();
    return () => {
      stop();
      watcher.reload = () => {};
    };
  }

  async load(
    userId: string,
    urgent = false,
    { signal, maxAgeMs = profileCacheFreshMs }: { signal?: AbortSignal; maxAgeMs?: number } = {}
  ): Promise<ProfileView> {
    const accountId = this.accountId();
    const cached = this.cache.get(userId);
    if (cached?.accountId === accountId && cached.fetchedAt + maxAgeMs > Date.now()) {
      return cached.profile;
    }

    const pending = this.requests.get(userId);
    if (pending?.accountId === accountId && !urgent) return this.awaitRequest(pending, signal);

    const failure = this.failures.get(userId);
    if (failure?.accountId === accountId && !urgent) {
      throw failure.error;
    }

    const queued: { cancel: (() => void) | null } = { cancel: null };
    const request = this.lookUp(userId, urgent, (cancelQueued) => {
      queued.cancel = cancelQueued;
    })
      .then((profile) => {
        if (this.requests.get(userId)?.request === request) {
          this.failures.delete(userId);
          this.cache.set(userId, {
            accountId,
            profile,
            fetchedAt: Date.now(),
          });
          this.watchers.get(userId)?.update();
        }
        return profile;
      })
      .catch((error: unknown) => {
        const rateLimited = isCoreError(error, 'rate_limited');
        const cancelled = error instanceof DOMException && error.name === 'AbortError';
        if (!rateLimited && !cancelled && this.requests.get(userId)?.request === request) {
          this.failures.set(
            userId,
            { accountId, error },
            isCoreError(error, 'not_found') ? { maxAge: profileCacheFreshMs } : undefined
          );
        }
        throw error;
      });
    const entry = {
      accountId,
      request,
      waiters: 0,
      cancel: () => {
        queued.cancel?.();
      },
    };
    this.requests.set(userId, entry);
    const clearRequest = () => {
      if (this.requests.get(userId)?.request === request) {
        this.requests.delete(userId);
      }
    };
    void request.then(clearRequest, clearRequest);
    return this.awaitRequest(entry, signal);
  }

  private awaitRequest(
    entry: { request: Promise<ProfileView>; waiters: number; cancel: () => void },
    signal?: AbortSignal
  ): Promise<ProfileView> {
    entry.waiters += 1;
    if (!signal) return entry.request;
    return new Promise<ProfileView>((resolve, reject) => {
      const onAbort = () => {
        entry.waiters -= 1;
        if (entry.waiters === 0) entry.cancel();
        reject(new DOMException('The profile lookup was cancelled', 'AbortError'));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      const settled = () => {
        signal.removeEventListener('abort', onAbort);
      };
      entry.request.then(resolve, reject).finally(settled);
    });
  }

  onChanged(listener: (userId: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  refresh(userId: string): Promise<ProfileView> {
    this.invalidate(userId);
    return this.load(userId, true);
  }

  forgetFailure(userId: string): void {
    this.failures.delete(userId);
  }

  invalidate(userId: string): void {
    const cached = this.cache.get(userId);
    if (cached) cached.fetchedAt = 0;
    this.failures.delete(userId);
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
    }, PROFILE_CHANGE_NOTIFY_MS);
  }

  private async lookUp(
    userId: string,
    urgent: boolean,
    onQueued: (cancel: () => void) => void
  ): Promise<ProfileView> {
    if (urgent) return this.request(userId, true);
    if (this.lookups < MAX_PROFILE_LOOKUPS) this.lookups += 1;
    else {
      await new Promise<void>((resolve, reject) => {
        const waiting = { resolve, reject };
        this.lookupQueue.push(waiting);
        onQueued(() => {
          const index = this.lookupQueue.indexOf(waiting);
          if (index === -1) return;
          this.lookupQueue.splice(index, 1);
          reject(new DOMException('The profile lookup was cancelled', 'AbortError'));
        });
      });
    }
    try {
      return await this.request(userId, false);
    } finally {
      const next = this.lookupQueue.pop();
      if (next) next.resolve();
      else this.lookups -= 1;
    }
  }

  private async request(userId: string, urgent: boolean): Promise<ProfileView> {
    for (let retried = false; ; retried = true) {
      if (!urgent || retried) {
        for (let wait = this.resumeAt - Date.now(); wait > 0; wait = this.resumeAt - Date.now()) {
          await sleep(wait);
        }
      }
      try {
        return await this.fetchProfile(userId);
      } catch (error) {
        if (!(error instanceof CoreError) || error.detail.code !== 'rate_limited') throw error;
        this.resumeAt = Math.max(
          this.resumeAt,
          Date.now() +
            Math.min(
              error.detail.retry_after_ms ?? PROFILE_RATE_LIMIT_PAUSE_MS,
              PROFILE_RETRY_AFTER_CAP_MS
            )
        );
        if (retried) throw error;
      }
    }
  }
}
