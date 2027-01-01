import { i18n } from '#lib/i18n.js';
import { mediaRetryDelay } from '#lib/ui/media-retry.js';
import {
  cachedMediaUrl,
  holdMediaUrl,
  loadMediaUrl,
  retryMediaUrl,
  type MediaFetcher,
} from '#lib/ui/media-url.js';

export class MediaLoad {
  url = $state<string | null>(null);
  failed = $state(false);
  #retryAt = $state(0);
  #clock = $state(Date.now());
  #generation = $state(0);
  #retryCount = 0;
  #retryNext = false;

  retryWait = $derived(Math.max(0, this.#retryAt - this.#clock));
  retryLabel = $derived(
    this.retryWait === 0
      ? i18n.t('common.retry')
      : i18n.t('timeline.retryMediaIn', { count: Math.ceil(this.retryWait / 1000) })
  );

  constructor(
    core: MediaFetcher,
    source: () => string | null,
    mime: () => string | null,
    wanted: () => boolean
  ) {
    let backoffSource: string | null = null;

    $effect(() => {
      if (!this.failed || this.retryWait === 0) return;
      const timeout = setTimeout(
        () => {
          this.#clock = Date.now();
        },
        Math.min(this.retryWait, 1000)
      );
      return () => {
        clearTimeout(timeout);
      };
    });

    $effect(() => {
      let active = true;
      const retry = this.#generation > 0 && this.#retryNext;
      this.#retryNext = false;
      const current = source();
      if (current === null) {
        this.url = null;
        return;
      }
      this.failed = false;
      if (current !== backoffSource) {
        backoffSource = current;
        this.#retryCount = 0;
        this.#retryAt = 0;
      }

      const release = holdMediaUrl(core, current, 0, 0);
      const cached = cachedMediaUrl(core, current, 0, 0);
      if (cached !== undefined) {
        this.url = cached;
        return release;
      }

      this.url = null;
      if (!wanted()) return release;
      const load = retry ? retryMediaUrl : loadMediaUrl;
      void load(core, current, 0, 0, mime())
        .then((url) => {
          if (!active) return;
          this.url = url;
          this.#retryCount = 0;
          this.#retryAt = 0;
        })
        .catch(() => {
          if (!active) return;
          this.failed = true;
          if (this.#retryCount > 0) {
            this.#retryAt = Date.now() + mediaRetryDelay(this.#retryCount);
            this.#clock = Date.now();
          }
        });
      return () => {
        active = false;
        release();
      };
    });
  }

  retry(): void {
    if (this.retryWait > 0) return;
    this.#retryCount += 1;
    this.#retryAt = 0;
    this.failed = false;
    this.#retryNext = true;
    this.#generation += 1;
  }
}
