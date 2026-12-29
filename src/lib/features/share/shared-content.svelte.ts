import { on } from 'svelte/events';
import { i18n } from '#lib/i18n.js';
import { boundServerIdentity, currentServerUser } from '#lib/notifications/room-names.js';
import { parseWorkerMessage } from '#lib/notifications/worker-message.js';
import { toasts } from '#lib/ui/toasts.svelte.js';
import { watchSharedContent, type ShareInbox } from './share-inbox.svelte.js';

export function trackSharedContent(shareInbox: ShareInbox): void {
  $effect(() => {
    const stop = watchSharedContent(shareInbox);
    if (!('serviceWorker' in navigator)) return stop;

    const off = on(navigator.serviceWorker, 'message', (event) => {
      const workerMessage = event as MessageEvent;
      const message = parseWorkerMessage(workerMessage.data);
      if (message?.type === 'sable:server-user') {
        workerMessage.ports[0]?.postMessage(boundServerIdentity());
      } else if (
        message?.type === 'sable:share' &&
        (!import.meta.env.VITE_SABLE_SERVER_URL ||
          (message.serverUserId && message.serverUserId === boundServerIdentity()))
      ) {
        if (!import.meta.env.VITE_SABLE_SERVER_URL) {
          shareInbox.accept(message.text, message.files);
        } else {
          void currentServerUser()
            .then((identity) => {
              if (identity === message.serverUserId && identity === boundServerIdentity()) {
                shareInbox.accept(message.text, message.files);
              }
            })
            .catch((error: unknown) => {
              console.warn('[sable share] shared content could not be verified', error);
              toasts.error(i18n.t('errors.actionFailed'));
            });
        }
      }
    });
    navigator.serviceWorker.controller?.postMessage({ type: 'sable:share-take' });

    return () => {
      off();
      stop();
    };
  });
}
