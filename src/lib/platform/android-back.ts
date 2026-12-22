import { isAndroid } from './os.js';

export type AndroidBackAction = 'back' | 'home' | 'exit';

export function androidBackAction(
  canGoBack: boolean,
  pathname: string,
  homePath: string
): AndroidBackAction {
  if (canGoBack) return 'back';
  return pathname === homePath ? 'exit' : 'home';
}

declare global {
  interface Window {
    __sableAndroidBack?: () => boolean;
    __sableAndroidBackGesture?: { setHandled(handled: boolean): void };
  }
}

/**
 * Hands the hardware back key to the page. The shell falls back to
 * backgrounding the app when the handler returns false, and lets the system
 * animate the app away while the page reports that it has nothing to go back to.
 * Reads `pathname` while installing, so an effect that installs this runs again
 * when the path changes.
 */
export function installAndroidBack(options: {
  pathname: () => string;
  homePath: string;
  goHome: () => void;
  goUp?: () => boolean;
  staysOpen?: () => boolean;
}): () => void {
  if (!isAndroid()) return () => {};

  const navigation = 'navigation' in window ? window.navigation : undefined;
  const action = (): AndroidBackAction =>
    androidBackAction(
      navigation ? navigation.canGoBack : history.length > 1,
      options.pathname(),
      options.homePath
    );
  const handler = (): boolean => {
    const next = action();
    if (next === 'back' && !options.goUp?.()) history.back();
    if (next === 'home') options.goHome();
    return next !== 'exit';
  };
  const report = (): void => {
    window.__sableAndroidBackGesture?.setHandled(
      options.staysOpen?.() === true || action() !== 'exit'
    );
  };
  window.__sableAndroidBack = handler;
  report();
  navigation?.addEventListener('currententrychange', report);
  return () => {
    navigation?.removeEventListener('currententrychange', report);
    if (window.__sableAndroidBack === handler) delete window.__sableAndroidBack;
  };
}
