import { currentDeepLinks, deliversDeepLinks, subscribeDeepLinks } from './deep-links';
import { electronBridge } from './electron';
import { parseShellAction, type ShellAction, type ShellMenuEntry } from './shell-action-types';

export function setShellMenu(entries: ShellMenuEntry[]): void {
  void electronBridge()
    ?.setShellMenu(entries)
    .catch((error: unknown) => {
      console.warn('[sable shell] the jump list was not updated', error);
    });
}

export function watchShellActions(run: (action: ShellAction) => void): () => void {
  if (!deliversDeepLinks()) return () => {};
  let stopped = false;
  let unsubscribe: (() => void) | undefined;
  const receive = (urls: string[]): void => {
    if (stopped) return;
    for (const url of urls) {
      const action = parseShellAction(url);
      if (action !== null) run(action);
    }
  };
  void subscribeDeepLinks(receive)
    .then(async (stop) => {
      if (stopped) {
        stop();
        return;
      }
      unsubscribe = stop;
      receive(await currentDeepLinks((url) => parseShellAction(url) !== null));
    })
    .catch((error: unknown) => {
      console.warn('[sable shell] subscribing to shell actions failed', error);
    });
  return () => {
    stopped = true;
    unsubscribe?.();
  };
}
