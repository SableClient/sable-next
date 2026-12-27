import { on } from 'svelte/events';

import type { Transport } from './index';
import { resetCachesWith } from './reset-caches';
import { createWebTransport, type CoreConnection } from './web';

function openNativeCore(): CoreConnection {
  const { port1, port2 } = new MessageChannel();
  window.postMessage('sable-core-connect', window.location.origin, [port2]);

  return {
    port: port1,
    onFailure(handler) {
      const release = on(window, 'message', (event) => {
        if (event.source !== window) return;
        const exit = (event.data as { sableCoreExit?: unknown } | null)?.sableCoreExit;
        if (typeof exit !== 'string') return;
        release();
        handler(exit);
      });
    },
    retire() {},
    copiesBuffers: true,
  };
}

export function createElectronTransport(): Transport {
  const transport = createWebTransport(openNativeCore, 'sable-media');

  return {
    ...transport,

    resetCaches(accountIds) {
      return resetCachesWith(() => transport.call('session.reset_local_cache', {}), accountIds);
    },

    deleteAccountStore() {
      return Promise.resolve();
    },
  };
}
