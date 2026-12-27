import { stringify } from 'safe-stable-stringify';

export function fingerprint(content: unknown): string {
  return stringify(content) ?? '';
}
