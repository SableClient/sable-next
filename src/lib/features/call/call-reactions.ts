import type { NotificationSounds } from '../notifications/sound';

type ReactionSound = Extract<keyof NotificationSounds, `reaction_${string}`>;

export type CallReaction = { name: string; emoji: string; sound?: ReactionSound };

export const REACTION_ACTIVE_TIME_MS = 3000;

/** Element Call's set: other clients match on `name`, so these must not change. */
export const CALL_REACTIONS: readonly CallReaction[] = [
  { name: 'thumbsup', emoji: '👍' },
  { name: 'party', emoji: '🎉', sound: 'reaction_party' },
  { name: 'clapping', emoji: '👏', sound: 'reaction_clap' },
  { name: 'dog', emoji: '🐶', sound: 'reaction_dog' },
  { name: 'cat', emoji: '🐱', sound: 'reaction_cat' },
  { name: 'lightbulb', emoji: '💡', sound: 'reaction_lightbulb' },
  { name: 'crickets', emoji: '🦗', sound: 'reaction_crickets' },
  { name: 'thumbsdown', emoji: '👎' },
  { name: 'dizzy', emoji: '😵‍💫' },
  { name: 'ok', emoji: '👌' },
  { name: 'heart', emoji: '🥰' },
  { name: 'laugh', emoji: '😄' },
  { name: 'deer', emoji: '🦌', sound: 'reaction_deer' },
  { name: 'rock', emoji: '🤘', sound: 'reaction_rock' },
  { name: 'wave', emoji: '👋', sound: 'reaction_wave' },
  { name: 'drum', emoji: '🥁', sound: 'reaction_baduntss' },
  { name: 'bell', emoji: '🛎️', sound: 'reaction_bell' },
];

export function reactionSound(name: string): ReactionSound {
  return CALL_REACTIONS.find((reaction) => reaction.name === name)?.sound ?? 'reaction_generic';
}
