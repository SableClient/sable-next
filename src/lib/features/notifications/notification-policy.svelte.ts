import type { CoreClient } from '#lib/core/client.svelte.js';
import { putPushContentPolicy } from '#lib/notifications/room-names.js';
import { setNativeNotificationPolicy } from '#lib/platform/native-notifications.js';
import { streamerMode } from '#lib/privacy/streamer-mode.svelte.js';
import { preferences, readReceiptIsPrivate } from '#lib/settings/preferences.svelte.js';

export function trackNotificationPolicy(core: CoreClient): void {
  const quietWhenActiveElsewhere = $derived(preferences.pushInactiveTimeout !== 'off');

  $effect(() => {
    void core.accountRevision;
    if (core.status !== 'ready') return;

    const showsNames = streamerMode.notifications === 'show';
    const showsContent = preferences.notificationContent && showsNames;
    const alertsEnabled =
      preferences.systemNotifications && streamerMode.notifications !== 'suppress';
    const playsSounds = preferences.notificationSounds && !streamerMode.mutesSounds;

    void core.rpc.notifications
      .setOptions({
        enabled: alertsEnabled,
        names: showsNames,
        content: showsContent,
        encrypted_content: preferences.notificationEncryptedContent,
        sounds: playsSounds,
        notify_once: preferences.notifyOnce,
        in_app_banners: preferences.inAppBanners,
      })
      .catch((error: unknown) => {
        console.warn('[sable notifications] notification settings not applied', error);
      });

    void setNativeNotificationPolicy({
      enabled: alertsEnabled,
      names: showsNames,
      content: showsContent,
      encryptedContent: showsContent && preferences.notificationEncryptedContent,
      sounds: playsSounds,
      notifyOnce: preferences.notifyOnce,
      clearOnRead: preferences.clearNotificationsOnRead,
      privateReceipts: readReceiptIsPrivate(),
      quietWhenActiveElsewhere,
      inAppBanners: preferences.inAppBanners,
      syncOnPush: preferences.syncOnPush,
    }).catch((error: unknown) => {
      console.debug('[sable notifications] native content policy not applied', error);
    });

    void putPushContentPolicy({
      enabled: alertsEnabled,
      names: showsNames,
      content: showsContent,
      encryptedContent: preferences.notificationEncryptedContent,
      notifyOnce: preferences.notifyOnce,
      clearOnRead: preferences.clearNotificationsOnRead,
      quietWhenActiveElsewhere,
      inAppBanners: preferences.inAppBanners,
    });
  });
}
