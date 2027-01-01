import { electronBridge } from './electron';
import { parseShellAction, type ShellAction, type ShellMenuEntry } from './shell-action-types';
import { watchDeepLinks } from './watch-deep-links';

export function setShellMenu(entries: ShellMenuEntry[]): void {
  void electronBridge()
    ?.setShellMenu(entries)
    .catch((error: unknown) => {
      console.warn('[sable shell] the jump list was not updated', error);
    });
}

export function watchShellActions(run: (action: ShellAction) => void): () => void {
  return watchDeepLinks(parseShellAction, run, '[sable shell] subscribing to shell actions failed');
}
