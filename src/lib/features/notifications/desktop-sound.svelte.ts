import { electronBridge } from '#lib/platform/electron.js';
import { postsOverDesktopBus } from '#lib/platform/notifications.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import { notificationChimeBuffer, onCustomChimeForgotten } from './sound';
import { encodeWav } from './wav';

export function syncDesktopNotificationSound(): (() => void) | undefined {
  const bridge = electronBridge();
  if (!bridge || !postsOverDesktopBus()) return;

  let customChanges = $state(0);
  const stopListening = onCustomChimeForgotten(() => {
    customChanges += 1;
  });
  let revision = 0;
  const stopEffects = $effect.root(() => {
    $effect(() => {
      void preferences.notificationChime;
      void customChanges;
      const volume = preferences.soundsNotificationVolume;
      const update = ++revision;
      void (async () => {
        const buffer = volume > 0 ? await notificationChimeBuffer() : null;
        const wav = buffer ? await encodeWav(buffer, volume) : null;
        if (update === revision) await bridge.setNotificationSound(wav);
      })().catch((error: unknown) => {
        console.warn('[sable notification sound] desktop sound update failed', error);
      });
    });
  });
  return () => {
    stopListening();
    stopEffects();
  };
}
