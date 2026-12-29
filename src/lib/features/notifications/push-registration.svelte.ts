import { onMount } from 'svelte';
import { on } from 'svelte/events';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { forgetPushSessions, PUSH_ACTIVATION_TTL_MS } from '#lib/notifications/room-names.js';
import { pushOverride } from '#lib/notifications/push-config.js';
import { parseWorkerMessage } from '#lib/notifications/worker-message.js';
import { watchNativePushTokens } from '#lib/platform/native-notifications.js';
import { deliversWebPush } from '#lib/platform/notifications.js';
import { hostsServiceWorker } from '#lib/platform/service-worker.js';
import { windowActivity } from '#lib/platform/window-activity.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { registerNativePush, retryNativePushNow, unregisterNativePush } from './native-push.js';
import { onPermissionGranted } from './present.js';
import { clearPushFailure, recordPushFailure } from './push-failure.js';
import { answerPushEvent, sharePushSession } from './push-session.js';
import { unregisterVoipPusher } from './voip-push.js';
import { dropPushSubscription, pusherDisplayName, syncPushSubscription } from './web-push.js';

export function trackPushRegistration(core: CoreClient): void {
  const pushDeviceName = $derived(pusherDisplayName(core));

  $effect(() => {
    void core.accountRevision;
    void pushDeviceName;
    void preferences.richPushPayloads;
    void preferences.pushEmbeddedServerUrl;
    if (core.status !== 'ready') return;
    void unregisterVoipPusher(core);

    if (!preferences.systemNotifications) {
      void unregisterNativePush().catch((error: unknown) => {
        console.debug('[sable notifications] native push not unregistered', error);
      });
      return;
    }

    void registerNativePush(pushOverride(), core.session, core.accounts).catch((error: unknown) => {
      console.debug('[sable notifications] native push not registered', error);
    });
  });

  $effect(() => {
    if (windowActivity.visible && core.status === 'ready' && preferences.systemNotifications) {
      void retryNativePushNow();
    }
  });

  $effect(() => {
    if (core.status !== 'ready' || !preferences.systemNotifications) return;
    return onPermissionGranted(() => void retryNativePushNow());
  });

  onMount(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void watchNativePushTokens(() => {
      if (core.status === 'ready' && preferences.systemNotifications) {
        void registerNativePush(pushOverride(), core.session, core.accounts).catch(
          (error: unknown) => {
            console.debug('[sable notifications] rotated token not registered', error);
          }
        );
      }
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch((error: unknown) => {
        console.debug('[sable notifications] push token listener not attached', error);
      });
    return () => {
      disposed = true;
      stop?.();
    };
  });

  $effect(() => {
    if (core.status !== 'ready' || preferences.systemNotifications || !deliversWebPush()) return;

    void dropPushSubscription(core, pushOverride()).catch((error: unknown) => {
      console.debug('[sable notifications] push not dropped', error);
    });
  });

  $effect(() => {
    void core.session?.user_id;
    if (core.status !== 'ready' || !deliversWebPush()) return;
    // The worker acks the MSC4174 validation push with it, whatever the payload format.
    if (!preferences.systemNotifications) {
      void forgetPushSessions();
      return;
    }
    return sharePushSession(core);
  });

  $effect(() => {
    if (core.status !== 'ready' || !hostsServiceWorker()) return;

    return on(navigator.serviceWorker, 'message', (event) => {
      const message = event as MessageEvent;
      const port = message.ports.at(0);
      if (parseWorkerMessage(message.data)?.type !== 'sable:push-event' || !port) return;
      void answerPushEvent(core, message.data).then((fetched) => {
        port.postMessage(fetched);
      });
    });
  });

  // The browser can rotate a subscription behind our back, so the worker asks
  // for a fresh look rather than the app polling for one.
  $effect(() => {
    if (core.status !== 'ready' || !preferences.systemNotifications || !deliversWebPush()) return;

    // Read before the first await, or a retargeted gateway never re-registers.
    const override = pushOverride();
    void pushDeviceName;

    let synced = 0;
    const resync = (): void => {
      synced = Date.now();
      void syncPushSubscription(core, override).then(clearPushFailure, (error: unknown) => {
        recordPushFailure(error);
        console.debug('[sable notifications] push not registered', error);
      });
    };
    resync();

    // Retries a validation push missed while suspended, once its token has expired.
    const stopVisible = on(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - synced >= PUSH_ACTIVATION_TTL_MS)
        resync();
    });
    const stopGranted = onPermissionGranted(resync);
    const stopMessages = on(navigator.serviceWorker, 'message', (event) => {
      const message = parseWorkerMessage((event as MessageEvent).data);
      if (message?.type === 'sable:push-resubscribe') resync();
      if (message?.type === 'sable:webpush-ack') {
        void core.rpc.push
          .ackWebPusher({ app_id: message.appId, ack_token: message.ackToken })
          .catch((error: unknown) => {
            console.debug('[sable notifications] web push not acknowledged', error);
          });
      }
    });
    return () => {
      stopVisible();
      stopGranted();
      stopMessages();
    };
  });
}
