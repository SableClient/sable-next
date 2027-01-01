import { stringList } from '#lib/guards.js';

export function parseShortcodes(value: unknown): string[] {
  return [...new Set(stringList(value))];
}
