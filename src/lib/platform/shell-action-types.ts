export type ShellAction =
  | { kind: 'settings' }
  | { kind: 'search' }
  | { kind: 'account'; accountId: string };

export type ShellMenuEntry = ShellAction & { label: string };

const ACTION_HOST = 'action';

export function shellActionUrl(scheme: string, action: ShellAction): string {
  const path =
    action.kind === 'account' ? `account/${encodeURIComponent(action.accountId)}` : action.kind;
  return `${scheme}://${ACTION_HOST}/${path}`;
}

export function parseShellAction(href: string): ShellAction | null {
  const url = URL.parse(href);
  if (!url || url.host !== ACTION_HOST || ['http:', 'https:'].includes(url.protocol)) return null;
  const parts = url.pathname.split('/').slice(1);
  const [kind, id] = parts;
  if (kind === 'settings' || kind === 'search') return parts.length === 1 ? { kind } : null;
  if (kind === 'account' && parts.length === 2 && id) {
    try {
      return { kind, accountId: decodeURIComponent(id) };
    } catch {
      return null;
    }
  }
  return null;
}
