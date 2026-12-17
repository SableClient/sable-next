import { expect, test } from 'vitest';

import type { MemberView, RoomPowerLevelsView } from '#src/generated/protocol';

import { ROOM_MENTION_CONFIRM_MEMBERS, roomMentionAudience } from './room-mention';

const levels = { notifications_room: 50 } as RoomPowerLevelsView;

function members(joined: number, left = 0): MemberView[] {
  return [
    ...Array.from({ length: joined }, () => ({ membership: 'join' }) as MemberView),
    ...Array.from({ length: left }, () => ({ membership: 'leave' }) as MemberView),
  ];
}

test('a large room asks, counting only joined members', () => {
  expect(roomMentionAudience(levels, 50, members(ROOM_MENTION_CONFIRM_MEMBERS + 1, 30))).toBe(
    ROOM_MENTION_CONFIRM_MEMBERS + 1
  );
});

test('a room at the threshold does not ask', () => {
  expect(roomMentionAudience(levels, 50, members(ROOM_MENTION_CONFIRM_MEMBERS))).toBeNull();
});

test('someone who cannot notify the room is not asked', () => {
  expect(roomMentionAudience(levels, 49, members(200))).toBeNull();
  expect(roomMentionAudience(null, 100, members(200))).toBeNull();
});
