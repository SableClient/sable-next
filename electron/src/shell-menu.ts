import type { ShellMenuEntry } from '../../src/lib/platform/shell-action-types';

const MAX_ENTRIES = 8;
const MAX_LABEL_LENGTH = 200;

export function parseShellMenu(value: unknown): ShellMenuEntry[] | null {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) return null;
  const entries: ShellMenuEntry[] = [];
  for (const raw of value as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { kind, label, accountId } = raw as Record<string, unknown>;
    if (typeof label !== 'string' || label.length === 0 || label.length > MAX_LABEL_LENGTH) {
      return null;
    }
    if (kind === 'settings' || kind === 'search') entries.push({ kind, label });
    else if (kind === 'account' && typeof accountId === 'string' && accountId.length > 0) {
      entries.push({ kind, accountId, label });
    } else return null;
  }
  return entries;
}
