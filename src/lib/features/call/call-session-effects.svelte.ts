import { onMount, untrack } from 'svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { holdDisplayAwake } from '#lib/platform/display-awake.js';
import { setKeepScreenOn } from '#lib/platform/system-bars.js';
import { streamerMode, watchCaptureApps } from '#lib/privacy/streamer-mode.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import type { CallSession } from './call-session.svelte.js';
import { registerDesktopCallShortcuts } from './desktop-shortcuts.svelte.js';

export function trackCallSession(core: CoreClient, callSession: CallSession): void {
  onMount(() => registerDesktopCallShortcuts(callSession));
  $effect(() => {
    streamerMode.setCallShare(
      callSession.transport.connection === 'connected' && callSession.transport.screenShareEnabled
    );
  });
  $effect(() => {
    if (preferences.streamerModeAuto) return watchCaptureApps();
  });
  $effect(() => {
    if (!callSession.active) return;
    setKeepScreenOn(true);
    const releaseDisplay = holdDisplayAwake();
    return () => {
      setKeepScreenOn(false);
      releaseDisplay();
    };
  });
  $effect(() => {
    void callSession.setPictureInPicture(callSession.pictureInPicture);
  });
  $effect(() => {
    const inputMode = preferences.callInputMode;
    untrack(() => {
      callSession.setInputMode(inputMode);
    });
  });
  $effect(() => {
    void core.accountRevision;
    return () => void callSession.leave();
  });
}
