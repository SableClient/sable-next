import * as v from 'valibot';

import { lenientArray } from '#lib/lenient-array.js';

import type { CreateJoinRuleView, RoomJoinRuleView } from '#src/generated/protocol';

const NO_ADDITIONAL_CREATORS = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);

export function additionalCreatorsSupported(version: string): boolean {
  return version !== '' && !NO_ADDITIONAL_CREATORS.has(version);
}

const CreateSchema = v.fallback(
  v.object({
    room_version: v.fallback(v.string(), '1'),
    predecessor: v.fallback(v.nullable(v.object({ room_id: v.string() })), null),
    additional_creators: v.fallback(lenientArray(v.string()), []),
  }),
  { room_version: '1', predecessor: null, additional_creators: [] }
);
const CreateEventSchema = v.object({ sender: v.string(), content: CreateSchema });

const TextSchema = v.fallback(v.nullable(v.pipe(v.string(), v.minLength(1))), null);
const TombstoneSchema = v.fallback(v.object({ replacement_room: TextSchema, body: TextSchema }), {
  replacement_room: null,
  body: null,
});

export function readCreate(content: unknown): { version: string; predecessor: string | null } {
  const create = v.parse(CreateSchema, content);
  return { version: create.room_version, predecessor: create.predecessor?.room_id ?? null };
}

export function readFounders(event: unknown): string[] {
  const create = v.safeParse(CreateEventSchema, event);
  if (!create.success) return [];

  const { sender, content } = create.output;
  if (!additionalCreatorsSupported(content.room_version)) return [];

  return [...new Set([sender, ...content.additional_creators])];
}

export function readTombstone(content: unknown): {
  replacement: string | null;
  body: string | null;
} {
  const { replacement_room, body } = v.parse(TombstoneSchema, content);
  return { replacement: replacement_room, body };
}

export function readReplacementId(input: string): string | null {
  const id = input.trim();
  return /^![^\s:]+(:\S+)?$/.test(id) ? id : null;
}

export function replacementJoinRule(rule: RoomJoinRuleView | undefined): CreateJoinRuleView | null {
  switch (rule) {
    case 'invite':
    case 'knock':
    case 'restricted':
    case 'knock_restricted':
      return rule;
    default:
      return null;
  }
}
