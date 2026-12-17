import { invoke, isTauri } from '@tauri-apps/api/core';
import { authenticate, checkStatus } from '@tauri-apps/plugin-biometric';

import { i18n } from '../i18n.js';
import { isNativeMobile } from './os.js';

export type BiometricAvailability = 'available' | 'not-enrolled' | 'unavailable';

/** `unprotected` means the device has no passcode, so there is nothing to unlock with. */
export type OwnerAuthentication = 'granted' | 'denied' | 'unprotected';

export async function biometricAvailability(): Promise<BiometricAvailability> {
  if (!isNativeMobile()) return 'unavailable';
  try {
    const status = await checkStatus();
    if (status.isAvailable) return 'available';
    return status.errorCode === 'biometryNotEnrolled' ? 'not-enrolled' : 'unavailable';
  } catch (error) {
    console.warn('[sable app lock] biometric status unavailable', error);
    return 'unavailable';
  }
}

export async function authenticateOwner(): Promise<OwnerAuthentication> {
  try {
    await authenticate(i18n.t('appLock.prompt'), {
      allowDeviceCredential: true,
      title: i18n.t('appLock.promptTitle'),
    });
    return 'granted';
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      if (error.code === 'passcodeNotSet') return 'unprotected';
    }
    console.debug('[sable app lock] authentication not granted', error);
    return 'denied';
  }
}

export function setAppLockCover(enabled: boolean): void {
  if (!isTauri() || !isNativeMobile()) return;
  void invoke('set_app_lock_cover', { enabled }).catch((error: unknown) => {
    console.warn('[sable app lock] the app switcher cover was not updated', error);
  });
}
