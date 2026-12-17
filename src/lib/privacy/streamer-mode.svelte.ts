import { electronBridge } from '#lib/platform/electron.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

class StreamerMode {
  #captureApp = $state(false);
  #callShare = $state(false);

  get active(): boolean {
    return (
      preferences.streamerMode ||
      (preferences.streamerModeAuto && (this.#captureApp || this.#callShare))
    );
  }

  get automatic(): boolean {
    return this.active && !preferences.streamerMode;
  }

  get hidesPersonalInfo(): boolean {
    return this.active && preferences.streamerHidePersonalInfo;
  }

  get notifications(): 'show' | 'hide' | 'suppress' {
    return this.active ? preferences.streamerNotifications : 'show';
  }

  get mutesSounds(): boolean {
    return this.active && preferences.streamerMuteSounds;
  }

  setCaptureApp(running: boolean): void {
    this.#captureApp = running;
  }

  setCallShare(sharing: boolean): void {
    this.#callShare = sharing;
  }

  toggle(): void {
    setPreference('streamerMode', !preferences.streamerMode);
  }
}

export const streamerMode = new StreamerMode();

export function watchCaptureApps(): () => void {
  const stop = electronBridge()?.onCaptureApps((running) => {
    streamerMode.setCaptureApp(running);
  });
  return () => {
    stop?.();
    streamerMode.setCaptureApp(false);
  };
}
