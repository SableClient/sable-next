import type { PackImageView } from '#src/generated/protocol';
import type { Node as ProseMirrorNode } from 'prosemirror-model';

import type { Suggestion } from '#lib/editor/autocomplete.js';
import { composerSchema } from '#lib/editor/schema.js';
import { emoticonNode } from '#lib/editor/shortcodes.js';
import { emoteSuggestionId, ROOM_MENTION } from './suggestions';

export function suggestionNode(
  sigil: string,
  suggestion: Suggestion,
  emotes: readonly PackImageView[]
): ProseMirrorNode {
  if (sigil === '/' || sigil === '!') return composerSchema.text(suggestion.insert);

  if (sigil === '@') {
    if (suggestion.id === ROOM_MENTION) return composerSchema.nodes.room_ping.create();
    return composerSchema.nodes.mention.create({
      userId: suggestion.id,
      name: suggestion.insert,
    });
  }

  if (sigil === '#') {
    return composerSchema.nodes.mention.create({ userId: suggestion.id, name: suggestion.label });
  }

  const image = emotes.find((candidate) => emoteSuggestionId(candidate) === suggestion.id);
  if (!image) return composerSchema.text(suggestion.insert);

  return emoticonNode(image);
}
