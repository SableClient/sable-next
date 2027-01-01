import type { PronounView } from '#src/generated/protocol';

import { pronounSets } from '#lib/model/model.js';

export const MAX_PRONOUN_INPUT = 128;

export function pronounField(text: string): { summary: string; language?: string }[] {
  return pronounSets(text).map(({ summary, language }) =>
    language ? { summary, language } : { summary }
  );
}

export function pronounText(sets: readonly PronounView[]): string {
  return sets
    .map(({ summary, language }) => `${language ? `${language}:` : ''}${summary}`)
    .join(', ');
}
