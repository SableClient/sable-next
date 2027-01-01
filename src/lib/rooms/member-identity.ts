import type { MemberView } from '#src/generated/protocol';

const memberIndexes = new WeakMap<readonly MemberView[], Map<string, MemberView>>();

export function findMember(
  members: readonly MemberView[],
  userId: string | null | undefined
): MemberView | undefined {
  if (!userId) return undefined;

  let index = memberIndexes.get(members);
  if (!index) {
    index = new Map(members.map((member) => [member.user_id, member]));
    memberIndexes.set(members, index);
  }
  return index.get(userId);
}

export function memberName(members: readonly MemberView[], userId: string): string {
  return findMember(members, userId)?.display_name ?? userId;
}

export function memberAvatar(members: readonly MemberView[], userId: string): string | null {
  return findMember(members, userId)?.avatar_url ?? null;
}

export interface MemberIdentity {
  userId: string;
  name: string;
  avatar: string | null;
}

export function memberIdentity(members: readonly MemberView[], userId: string): MemberIdentity {
  return { userId, name: memberName(members, userId), avatar: memberAvatar(members, userId) };
}
