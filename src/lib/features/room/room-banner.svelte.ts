import type { CoreClient } from '#lib/core/client.svelte.js';

export const ROOM_BANNER_EVENT = 'page.codeberg.everypizza.room.banner';

export const bannerChanges = $state({ version: 0 });

export function bannerChanged(): void {
  bannerChanges.version += 1;
}

export async function readRoomBanner(core: CoreClient, roomId: string): Promise<string | null> {
  try {
    return await core.rpc.room_state.banner({ room_id: roomId });
  } catch (error) {
    console.debug('[sable room] banner unavailable', error);
    return null;
  }
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache nothing renders from
const banners = new Map<string, string | null>();

export function useRoomBanner(core: CoreClient, roomId: () => string | null) {
  let url = $state<string | null>(null);

  $effect(() => {
    const id = roomId();
    void bannerChanges.version;
    if (id === null) {
      url = null;
      return;
    }

    let current = true;
    url = banners.get(id) ?? null;
    void readRoomBanner(core, id).then((next) => {
      if (!current) return;
      banners.set(id, next);
      url = next;
    });
    return () => {
      current = false;
    };
  });

  return {
    get url() {
      return url;
    },
  };
}

export async function setRoomBanner(
  core: CoreClient,
  roomId: string,
  url: string | null
): Promise<void> {
  await core.rpc.room_state.setBanner({ room_id: roomId, url });
  bannerChanged();
}
