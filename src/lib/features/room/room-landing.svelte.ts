import { untrack } from 'svelte';
import { page } from '$app/state';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
import type { ThreadRoots } from '#lib/rooms/thread-roots.svelte.js';

import { notifiedRelation, type NotifiedRelation } from './messages/notified-relation.js';
import { dropSearchParams } from './room-navigation.js';
import type { RoomPanels } from './room-panels.svelte.js';

interface RoomLandingOptions {
  roomId: () => string;
  eventId: () => string | null;
  notifiedEventId: () => string | null;
  desktop: () => boolean;
  drawerCovered: () => boolean;
}

export class RoomLanding {
  threadEventId = $state<string | null>(null);
  #permalink = $state.raw<{
    roomId: string;
    eventId: string;
    rootEventId: string | null;
  } | null>(null);
  #notified = $state.raw<{ eventId: string; target: string } | null>(null);
  readonly #linkedThread = $derived(page.url.searchParams.get('thread'));
  readonly #resolvedPermalink = $derived.by(() =>
    this.#permalink?.roomId === this.options.roomId() &&
    this.#permalink.eventId === this.options.eventId()
      ? this.#permalink
      : null
  );
  readonly timelineEventId = $derived.by(
    () => this.#resolvedPermalink?.rootEventId ?? this.options.eventId()
  );
  readonly landingEventId = $derived.by(() => {
    const eventId = this.options.notifiedEventId();
    return this.#notified !== null && this.#notified.eventId === eventId
      ? this.#notified.target
      : eventId;
  });
  #openedLink: string | null = null;
  #handledLink: string | null = null;

  constructor(
    private readonly core: Pick<CoreClient, 'rpc'>,
    private readonly panels: RoomPanels,
    private readonly threads: ThreadRoots,
    private readonly options: RoomLandingOptions
  ) {}

  get resolving(): boolean {
    return this.options.eventId() !== null && this.#resolvedPermalink === null;
  }

  readonly openThread = (rootEventId: string, targetEventId: string | null = null): void => {
    this.threadEventId = targetEventId;
    this.threads.markRootRead(rootEventId);
    this.panels.openThread(rootEventId);
  };

  readonly closeThread = (): void => {
    this.panels.closeThread(this.options.desktop());
    this.threadEventId = null;
    this.#openedLink = null;
    this.#clearLink();
  };

  reset(): void {
    this.threadEventId = null;
    this.#openedLink = null;
    this.#handledLink = null;
  }

  track(): void {
    $effect(() => {
      const rootId = this.#linkedThread;
      if (!this.options.drawerCovered() && rootId?.startsWith('$')) {
        if (this.#handledLink === rootId) return;
        this.#handledLink = rootId;
        this.#openedLink = rootId;
        untrack(() => {
          this.openThread(rootId);
        });
      } else if (rootId === null) {
        this.#handledLink = null;
        if (this.#openedLink === null) return;
        const previous = this.#openedLink;
        this.#openedLink = null;
        untrack(() => {
          if (this.panels.threadRootId === previous) this.closeThread();
        });
      }
    });

    $effect(() => {
      const current = this.panels.threadRootId;
      if (this.#openedLink !== null && current !== this.#openedLink) {
        this.#openedLink = null;
        untrack(() => {
          this.#clearLink();
        });
      }
    });

    $effect(() => {
      const eventId = this.options.eventId();
      const roomId = this.options.roomId();
      if (eventId === null || this.#linkedThread !== null) return;
      let active = true;
      void this.#relationOf(roomId, eventId)
        .then((relation) => {
          if (!active) return;
          const rootEventId = relation?.thread ? relation.eventId : null;
          this.#permalink = { roomId, eventId, rootEventId };
          if (rootEventId !== null) this.openThread(rootEventId, eventId);
          else this.closeThread();
        })
        .catch((error: unknown) => {
          if (!active) return;
          this.#permalink = { roomId, eventId, rootEventId: null };
          this.closeThread();
          console.debug('[sable room] linked event unavailable', error);
        });
      return () => {
        active = false;
      };
    });

    $effect(() => {
      const eventId = this.options.notifiedEventId();
      const roomId = this.options.roomId();
      if (eventId === null) return;
      let active = true;
      this.#relationOf(roomId, eventId)
        .then((relation) => {
          if (!active || relation === null) return;
          this.#notified = { eventId, target: relation.eventId };
          if (relation.thread) this.openThread(relation.eventId, eventId);
        })
        .catch((error: unknown) => {
          console.debug('[sable room] notified event unavailable', error);
        });
      return () => {
        active = false;
      };
    });
  }

  #clearLink(): void {
    if (this.#linkedThread === null) return;
    const { href } = page.url;
    void afterOverlayPops().then(() => {
      if (href === page.url.href) return dropSearchParams(['thread']);
    });
  }

  async #relationOf(roomId: string, eventId: string): Promise<NotifiedRelation | null> {
    const { source } = await this.core.rpc.timeline.eventSource({
      room_id: roomId,
      event_id: eventId,
      include_original: false,
    });
    return notifiedRelation(source);
  }
}
