import type { MembershipChangeView, TimelineItemView } from '#src/generated/protocol';

import type { Translate } from '../timeline/state-event-text';
import { isSentBeforeJoined } from '../timeline/timeline-format';

export type MemberGroupCategory =
  | 'joined'
  | 'left'
  | 'invited'
  | 'invitation_rejected'
  | 'knocked'
  | 'knock_retracted'
  | 'other'
  | 'name'
  | 'avatar';

const MEMBERSHIP_CATEGORIES: Partial<Record<MembershipChangeView, MemberGroupCategory>> = {
  joined: 'joined',
  invitation_accepted: 'joined',
  left: 'left',
  invited: 'invited',
  invitation_rejected: 'invitation_rejected',
  knocked: 'knocked',
  knock_retracted: 'knock_retracted',
  other: 'other',
};

const MAX_NAMES = 3;
const SHOWN_WITH_OTHERS = 2;
const MARK = '\u0000';

export function memberGroupCategory(item: TimelineItemView): MemberGroupCategory | null {
  if (item.event_id === null || item.reactions.length > 0) return null;
  const content = item.content;
  if (content.kind === 'membership') {
    return MEMBERSHIP_CATEGORIES[content.change] ?? null;
  }
  if (content.kind === 'profile_change') {
    if (content.display_name !== null) return 'name';
    return content.avatar !== null ? 'avatar' : null;
  }
  return null;
}

export type TimelineGroupKind = 'members' | 'before_join';

export interface TimelineUnit {
  item: TimelineItemView;
  index: number;
  group: readonly TimelineItemView[] | null;
  kind: TimelineGroupKind | null;
}

function foldsBeforeJoin(item: TimelineItemView): boolean {
  return (
    item.reactions.length === 0 &&
    item.thread_summary === null &&
    item.thread_root === null &&
    isSentBeforeJoined(item)
  );
}

function groupKind(item: TimelineItemView): TimelineGroupKind | null {
  if (memberGroupCategory(item) !== null) return 'members';
  return foldsBeforeJoin(item) ? 'before_join' : null;
}

function isDateDivider(item: TimelineItemView): boolean {
  return item.content.kind === 'date_divider';
}

// A run carries on across days, and its last day divider moves after it to date what follows.
export function groupTimelineRuns(items: readonly TimelineItemView[]): TimelineUnit[] {
  const units: TimelineUnit[] = [];
  let start = 0;
  while (start < items.length) {
    const kind = groupKind(items[start]);
    let end = start;
    let divider: number | null = null;
    if (kind !== null) {
      while (end < items.length) {
        if (groupKind(items[end]) === kind) {
          end += 1;
        } else if (
          isDateDivider(items[end]) &&
          end + 1 < items.length &&
          groupKind(items[end + 1]) === kind
        ) {
          divider = end;
          end += 1;
        } else {
          break;
        }
      }
    }
    const group = items.slice(start, end).filter((item) => !isDateDivider(item));
    if (kind !== null && group.length >= 2) {
      units.push({ item: items[end - 1], index: end - 1, group, kind });
      if (divider !== null && end < items.length && !isDateDivider(items[end])) {
        units.push({ item: items[divider], index: divider, group: null, kind: null });
      }
      start = end;
    } else {
      units.push({ item: items[start], index: start, group: null, kind: null });
      start += 1;
    }
  }
  return withGroupReceiptsHoisted(units);
}

function withGroupReceiptsHoisted(units: TimelineUnit[]): TimelineUnit[] {
  let holder = -1;
  units.forEach((unit, index) => {
    if (unit.group === null) {
      if (unit.item.event_id !== null) holder = index;
      return;
    }
    if (holder < 0 || !unit.group.some((member) => member.read_by.length > 0)) return;
    const item = units[holder].item;
    const readTimestamps: Record<string, number> = { ...item.read_timestamps };
    for (const member of unit.group) Object.assign(readTimestamps, member.read_timestamps);
    units[holder] = {
      ...units[holder],
      item: {
        ...item,
        read_by: [...new Set([...item.read_by, ...unit.group.flatMap((member) => member.read_by)])],
        read_timestamps: readTimestamps,
      },
    };
  });
  return units;
}

export interface MemberGroupUser {
  userId: string;
  name: string;
}

export interface MemberGroupSegment {
  category: MemberGroupCategory;
  users: MemberGroupUser[];
}

function groupUser(item: TimelineItemView): MemberGroupUser | null {
  const content = item.content;
  if (content.kind === 'membership') {
    return {
      userId: content.user_id,
      name: content.display_name ?? content.user_id,
    };
  }
  if (content.kind === 'profile_change') {
    return {
      userId: content.user_id,
      // eslint-disable-next-line no-restricted-properties -- the account name
      name: item.sender_name ?? content.user_id,
    };
  }
  return null;
}

export function memberGroupSegments(group: readonly TimelineItemView[]): MemberGroupSegment[] {
  const segments: MemberGroupSegment[] = [];
  for (const item of group) {
    const category = memberGroupCategory(item);
    const user = groupUser(item);
    if (category === null || user === null) continue;
    let segment = segments.find((candidate) => candidate.category === category);
    if (!segment) {
      segment = { category, users: [] };
      segments.push(segment);
    }
    if (!segment.users.some((known) => known.userId === user.userId)) segment.users.push(user);
  }
  return segments;
}

export type MemberGroupToken =
  | { kind: 'text'; text: string }
  | { kind: 'user'; userId: string; name: string }
  | { kind: 'others'; count: number; segment: number };

function list(locale: string, parts: readonly MemberGroupToken[][]): MemberGroupToken[] {
  const format = new Intl.ListFormat(locale, { type: 'conjunction' });
  const placeholders = parts.map((_part, index) => `${MARK}${String(index)}${MARK}`);
  const tokens: MemberGroupToken[] = [];
  for (const part of format.formatToParts(placeholders)) {
    if (part.type === 'element') tokens.push(...parts[Number(part.value.slice(1, -1))]);
    else tokens.push({ kind: 'text', text: part.value });
  }
  return tokens;
}

function segmentTokens(
  segment: MemberGroupSegment,
  index: number,
  t: Translate,
  locale: string
): MemberGroupToken[] {
  const users = segment.users;
  const shown = users.length > MAX_NAMES ? users.slice(0, SHOWN_WITH_OTHERS) : users;
  const names: MemberGroupToken[][] = shown.map((user) => [{ kind: 'user', ...user }]);
  if (shown.length < users.length) {
    names.push([{ kind: 'others', count: users.length - shown.length, segment: index }]);
  }
  const sentence = t(`timeline.memberGroup.${segment.category}`, {
    users: MARK,
    count: users.length,
  });
  const at = sentence.indexOf(MARK);
  if (at === -1) return [{ kind: 'text', text: sentence }];
  return [
    { kind: 'text', text: sentence.slice(0, at) },
    ...list(locale, names),
    { kind: 'text', text: sentence.slice(at + 1) },
  ];
}

export function memberGroupSummary(
  segments: readonly MemberGroupSegment[],
  t: Translate,
  locale: string
): MemberGroupToken[] {
  return list(
    locale,
    segments.map((segment, index) => segmentTokens(segment, index, t, locale))
  ).filter((token) => token.kind !== 'text' || token.text !== '');
}
