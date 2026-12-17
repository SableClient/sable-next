import { electronBridge } from './electron';
import { isNativeMobile } from './os';

export function holdDisplayAwake(): () => void {
  const electron = electronBridge();
  if (electron) {
    electron.keepDisplayAwake(true);
    return () => {
      electron.keepDisplayAwake(false);
    };
  }
  if (isNativeMobile() || !('wakeLock' in navigator)) return () => {};

  let released = false;
  let sentinel: WakeLockSentinel | null = null;
  let requesting = false;

  const acquire = async (): Promise<void> => {
    if (requesting || sentinel !== null || document.visibilityState !== 'visible') return;
    requesting = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (released) {
        void lock.release();
        return;
      }
      sentinel = lock;
      lock.addEventListener('release', () => {
        if (sentinel === lock) sentinel = null;
      });
    } catch (cause) {
      console.debug('[sable platform] screen wake lock unavailable', cause);
    } finally {
      requesting = false;
    }
  };

  const onVisibility = (): void => {
    void acquire();
  };
  document.addEventListener('visibilitychange', onVisibility);
  void acquire();

  return () => {
    released = true;
    document.removeEventListener('visibilitychange', onVisibility);
    void sentinel?.release();
    sentinel = null;
  };
}
