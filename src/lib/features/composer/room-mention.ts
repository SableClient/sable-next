import type { MemberView, RoomPowerLevelsView } from '#src/generated/protocol';

export const ROOM_MENTION_CONFIRM_MEMBERS = 50;

/** How many people an `@room` would notify, or `null` when it asks for no confirmation. */
export function roomMentionAudience(
  levels: RoomPowerLevelsView | null,
  ownPowerLevel: number,
  members: readonly MemberView[]
): number | null {
  if (levels === null || ownPowerLevel < levels.notifications_room) return null;
  const joined = members.filter((member) => member.membership === 'join').length;
  return joined > ROOM_MENTION_CONFIRM_MEMBERS ? joined : null;
}
