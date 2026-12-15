import { untrack } from 'svelte';

export interface LoaderOptions<T> {
  resetOn?: () => unknown;
  reloadOn?: () => unknown;
  enabled?: () => boolean;
  onLoad?: (data: T) => void;
  onError?: (cause: unknown) => void;
}

export class Loader<T> {
  data = $state.raw<T | null>(null);
  error = $state.raw<unknown>(undefined);
  failed = $state(false);
  #inflight = $state(false);
  #run = 0;
  #fetch: () => Promise<T>;
  #options: LoaderOptions<T>;

  loading = $derived(this.data === null && (!this.failed || this.#inflight));
  refreshing = $derived(this.#inflight && this.data !== null);

  constructor(fetch: () => Promise<T>, options: LoaderOptions<T> = {}) {
    this.#fetch = fetch;
    this.#options = options;
    let scope: unknown;
    let started = false;
    $effect(() => {
      const nextScope = options.resetOn?.();
      void options.reloadOn?.();
      const enabled = options.enabled?.() ?? true;
      untrack(() => {
        if (started && nextScope !== scope) this.reset();
        started = true;
        scope = nextScope;
        if (enabled) void this.load();
      });
      return () => {
        this.#run += 1;
      };
    });
  }

  async load(): Promise<boolean> {
    const run = ++this.#run;
    this.#inflight = true;
    this.failed = false;
    this.error = undefined;
    try {
      const next = await this.#fetch();
      if (run !== this.#run) return false;
      this.data = next;
      this.#inflight = false;
      this.#options.onLoad?.(next);
      return true;
    } catch (cause) {
      if (run !== this.#run) return false;
      this.error = cause;
      this.failed = true;
      this.#inflight = false;
      this.#options.onError?.(cause);
      return false;
    }
  }

  set(next: T): void {
    this.#run += 1;
    this.data = next;
    this.failed = false;
    this.error = undefined;
    this.#inflight = false;
  }

  reset(): void {
    this.#run += 1;
    this.data = null;
    this.failed = false;
    this.error = undefined;
    this.#inflight = false;
  }
}
