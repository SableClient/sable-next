import type { CoreClient } from '#lib/core/client.svelte.js';
import { windowActivity } from '#lib/platform/window-activity.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { presenceOverride, PublishedStatus, statusEdits } from './presence-override.svelte.js';

const PRESENCE_SETTLE_MS = 2_000;
const DEVICE_ACTIVITY_INTERVAL_MS = 60_000;

export function trackPresence(core: CoreClient): void {
  const active = $derived(windowActivity.active);
  const idle = $derived(windowActivity.idle);

  const publishedStatus = new PublishedStatus();
  $effect(() => {
    void core.accountRevision;
    if (core.status !== 'ready') return;

    const revised = presenceOverride.supported;
    const message = revised ? '' : preferences.presenceStatusMessage.trim();
    const picked = revised ? 'online' : preferences.presence;
    const presence = preferences.sendPresence ? picked : 'offline';
    const away = presence === 'online' && (!active || idle);
    const status = preferences.sendPresence && message ? message : null;
    const edits = statusEdits.count;
    const accountId = core.session?.account_id ?? '';
    const sharing = preferences.sendPresence;
    const keep = sharing && publishedStatus.keepsServerMessage(accountId);
    const timer = setTimeout(() => {
      void core.rpc.account
        .setPresence({
          presence: away ? 'unavailable' : presence,
          status_message: status,
          keep_status_message: keep,
        })
        .then(() => {
          publishedStatus.published(accountId, sharing, edits);
        })
        .catch((error: unknown) => {
          console.debug('[sable presence] presence not sent', error);
        });
    }, PRESENCE_SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  let deviceActivityWritten = false;

  $effect(() => {
    void core.accountRevision;
    const accountId = core.session?.account_id;
    if (core.status !== 'ready' || !accountId) return;

    const write = (isActive: boolean): void => {
      deviceActivityWritten = isActive;
      void core.rpc.account.setDeviceActivity({ active: isActive }).catch((error: unknown) => {
        console.warn('[sable activity] device activity not written', error);
      });
    };
    if (preferences.pushInactiveTimeout === 'off') {
      if (deviceActivityWritten) write(false);
      return;
    }
    if (active && !idle) {
      write(true);
      const timer = setInterval(() => {
        write(true);
      }, DEVICE_ACTIVITY_INTERVAL_MS);
      return () => {
        clearInterval(timer);
      };
    }

    const delay = !active && !idle ? Number(preferences.pushInactiveTimeout) * 60_000 : 0;
    const timer = setTimeout(() => {
      write(false);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  });
}
