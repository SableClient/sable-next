import { i18n } from '#lib/i18n.js';
import { boundServerIdentity, currentServerUser } from '#lib/notifications/room-names.js';
import { onWorkerMessage } from '#lib/notifications/worker-message.js';
import { hostsServiceWorker } from '#lib/platform/service-worker.js';
import { toasts } from '#lib/ui/toasts.svelte.js';
import { watchSharedContent, type ShareInbox } from './share-inbox.svelte.js';

export function trackSharedContent(shareInbox: ShareInbox): void {
  $effect(() => {
    const stop = watchSharedContent(shareInbox);
    if (!hostsServiceWorker()) return stop;

    const off = onWorkerMessage((message, event) => {
      if (message.type === 'sable:server-user') {
        event.ports[0]?.postMessage(boundServerIdentity());
        return;
      }
      if (message.type !== 'sable:share') return;
      if (!import.meta.env.VITE_SABLE_SERVER_URL) {
        shareInbox.accept(message.text, message.files);
        return;
      }
      if (!message.serverUserId || message.serverUserId !== boundServerIdentity()) return;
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
    });
    navigator.serviceWorker.controller?.postMessage({ type: 'sable:share-take' });

    return () => {
      off();
      stop();
    };
  });
}
