import { onDestroy, tick } from 'svelte';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { runtimeConfig } from '#lib/config/runtime-config.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { watchSearchPeers } from './search-peer.js';

export function trackSearchOptions(core: CoreClient): void {
  let stopSearchPeers: (() => void) | null = null;
  let searchPeerKey: string | null = null;
  let searchOptionsReady: Promise<unknown> = Promise.resolve();
  onDestroy(() => stopSearchPeers?.());

  $effect(() => {
    void core.accountRevision;
    const sharing = preferences.searchSharing && typeof RTCPeerConnection !== 'undefined';
    const peerKey =
      core.status === 'ready' && sharing
        ? `${core.session?.account_id}:${core.accountRevision}`
        : null;
    if (peerKey !== searchPeerKey) {
      stopSearchPeers?.();
      stopSearchPeers = null;
      searchPeerKey = peerKey;
    }
    if (core.status !== 'ready') return;
    let current = true;

    searchOptionsReady = core.rpc.session.setSearchOptions({
      disk_budget_mb: Number(preferences.searchIndexLimit),
      crawler: preferences.searchCrawler,
      sharing,
      unmetered_only: preferences.searchUnmeteredOnly,
      server_search: preferences.serverSearch,
      tuning: {
        crawl_pause_ms: Number(preferences.searchCrawlPause) * 1000,
        trickle_pause_ms: Number(preferences.searchTricklePause) * 1000,
        flush_interval_secs: Number(preferences.searchFlushInterval),
        batch: Number(preferences.searchBatchSize),
        base_events: Number(preferences.searchBaseEvents),
        max_events: Number(preferences.searchMaxEvents),
      },
    });
    void Promise.all([searchOptionsReady, runtimeConfig()])
      .then(([, config]) => {
        if (current && peerKey !== null && stopSearchPeers === null) {
          stopSearchPeers = watchSearchPeers(core, {
            stunServers: config.searchSharing.stunServers,
            beforeStart: async () => {
              await tick();
              await searchOptionsReady;
            },
          });
        }
      })
      .catch((error: unknown) => {
        console.warn('[sable search] search options not applied', error);
      });
    return () => {
      current = false;
    };
  });
}
