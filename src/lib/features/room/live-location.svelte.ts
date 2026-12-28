import { createContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { openView } from '#lib/core/view-subscription.js';
import { geoUriFor } from '#lib/features/composer/composer-location.js';
import { watchFixes, type MeasuredFix, type WatchFailure } from '#lib/platform/geolocation.js';
import type { LiveLocationView } from '#src/generated/protocol';

const FIRST_FIX_TIMEOUT_MS = 30_000;

function position(roomId: string, fix: MeasuredFix) {
  const geoUri = geoUriFor(fix.latitude, fix.longitude, fix.accuracy);
  return geoUri === null
    ? null
    : { room_id: roomId, geo_uri: geoUri, measured_at: Math.round(fix.timestamp) };
}

/** Measures this device's position while it is shared in at least one room. */
export class LiveLocationSharing {
  readonly starting = new SvelteSet<string>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never rendered, the core's view is
  readonly #rooms = new Set<string>();
  /** The latest position, pending until the device has a first one. */
  #latest: Promise<MeasuredFix | WatchFailure> | null = null;
  #stopWatch: (() => void) | null = null;

  constructor(private readonly core: Pick<CoreClient, 'rpc'>) {}

  /** Rejects when the core could not start the share. */
  async start(roomId: string, durationMs: number): Promise<'started' | WatchFailure> {
    this.starting.add(roomId);
    try {
      const fix = await (this.#latest ??= this.#watch());
      if (typeof fix === 'string') return fix;
      const measured = position(roomId, fix);
      if (measured === null) return 'unavailable';
      await this.core.rpc.live_location.start({ ...measured, duration_ms: durationMs });
      this.#rooms.add(roomId);
      return 'started';
    } finally {
      this.starting.delete(roomId);
      this.#stopIfUnused();
    }
  }

  async stop(roomId: string): Promise<void> {
    this.#rooms.delete(roomId);
    this.#stopIfUnused();
    await this.core.rpc.live_location.stop({ room_id: roomId });
  }

  dispose(): void {
    this.#stopWatch?.();
    this.#stopWatch = null;
    this.#latest = null;
  }

  #watch(): Promise<MeasuredFix | WatchFailure> {
    const { promise, resolve } = Promise.withResolvers<MeasuredFix | WatchFailure>();
    setTimeout(resolve, FIRST_FIX_TIMEOUT_MS, 'unavailable');
    this.#stopWatch = watchFixes(
      (fix) => {
        resolve(fix);
        this.#latest = Promise.resolve(fix);
        for (const roomId of this.#rooms) void this.#update(roomId, fix);
      },
      (failure) => {
        resolve(failure);
        for (const roomId of this.#rooms) {
          this.stop(roomId).catch((error: unknown) => {
            console.warn('[sable location] live location not stopped', error);
          });
        }
      }
    );
    return promise;
  }

  async #update(roomId: string, fix: MeasuredFix): Promise<void> {
    const measured = position(roomId, fix);
    if (measured === null) return;
    try {
      if (await this.core.rpc.live_location.update(measured)) return;
      this.#rooms.delete(roomId);
      this.#stopIfUnused();
    } catch (error) {
      console.debug('[sable location] live position not updated', error);
    }
  }

  #stopIfUnused(): void {
    if (this.#rooms.size === 0 && this.starting.size === 0) this.dispose();
  }
}

export const [useLiveLocationSharing, provideLiveLocationSharing] =
  createContext<LiveLocationSharing>();

/** The live locations shared in the open room. */
export class RoomLiveLocations {
  shares = $state.raw<readonly LiveLocationView[]>([]);

  constructor(core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>, target: () => string) {
    $effect(() => {
      const roomId = target();
      this.shares = [];
      if (!roomId) return;
      return openView(core, {
        open: () => core.rpc.live_location.subscribe({ room_id: roomId }),
        select: (event) =>
          event.type === 'live_locations_view'
            ? { subscription: event.subscription, diffs: [event.shares] }
            : null,
        opened: (opened, held) => {
          this.shares = held.at(-1) ?? opened.shares;
        },
        update: (changes) => {
          this.shares = changes.at(-1) ?? this.shares;
        },
        failed: (error) => {
          console.debug('[sable location] live locations unavailable', error);
        },
      });
    });
  }
}
