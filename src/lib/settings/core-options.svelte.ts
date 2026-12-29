import type { CoreClient } from '#lib/core/client.svelte.js';
import { watchNetworkConditions } from '#lib/platform/network-conditions.js';
import { isNativeMobile } from '#lib/platform/os.js';
import { windowActivity } from '#lib/platform/window-activity.js';

import { preferences } from './preferences.svelte.js';

export function trackCoreOptions(core: CoreClient): void {
  $effect(() => {
    if (core.status !== 'ready') return;
    void core.rpc.account
      .setReadReceipts({ public: preferences.sendReadReceipts })
      .catch((error: unknown) => {
        console.warn('[sable receipts] read receipt setting not applied', error);
      });
  });

  $effect(() => {
    if (core.status !== 'ready') return;
    void core.rpc.session
      .setAppInForeground({ foreground: windowActivity.visible })
      .catch((error: unknown) => {
        console.debug('[sable activity] foreground not applied', error);
      });
  });

  $effect(() => {
    if (core.status !== 'ready' || isNativeMobile()) return;
    return watchNetworkConditions((conditions) => {
      void core.rpc.session.setNetworkConditions(conditions).catch((error: unknown) => {
        console.debug('[sable network] network conditions not applied', error);
      });
    });
  });
}
