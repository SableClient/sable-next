import {
  fromAbsolute,
  getLocalTimeZone,
  parseDateTime,
  toCalendarDateTime,
} from '@internationalized/date';

import type { CalendarItem, Frequency, RsvpStatusView } from '#src/generated/protocol';

import { DAY_MS, startOfDay } from '#lib/day.js';
import { buildCalendarEvent, calendarWallTimes } from '#lib/model/model.js';

export type { CalendarItem, Frequency } from '#src/generated/protocol';
export { readCalendarEntries as readEntries, tallyRsvps } from '#lib/model/model.js';

export const RSVP_EVENT = 'moe.sable.calendar.rsvp';

export type RsvpStatus = RsvpStatusView;

const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

export interface Occurrence {
  item: CalendarItem;
  recurrenceId: string | null;
  start: number;
  end: number;
}

export function localToEpoch(local: string, timeZone: string | null): number | null {
  if (!LOCAL_DATE_TIME.test(local)) return null;
  try {
    return parseDateTime(local)
      .toDate(timeZone ?? getLocalTimeZone())
      .getTime();
  } catch {
    return null;
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function epochToLocal(epoch: number): string {
  const at = new Date(epoch);
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:00`;
}

/** A wall time past every start before `to` in `timeZone`, with a day to spare for its offset. */
function wallTimeAfter(to: number, timeZone: string | null): string | null {
  const after = to + DAY_MS;
  if (timeZone === null) return epochToLocal(after);
  try {
    return toCalendarDateTime(fromAbsolute(after, timeZone)).toString().slice(0, 19);
  } catch {
    return null;
  }
}

function occurrences(item: CalendarItem, from: number, to: number): Occurrence[] {
  const before = wallTimeAfter(to, item.time_zone);
  if (before === null) return [];
  const found: Occurrence[] = [];
  const until = item.recurrence?.until
    ? localToEpoch(item.recurrence.until.slice(0, 19), item.time_zone)
    : null;
  for (const local of calendarWallTimes(item, before)) {
    const start = localToEpoch(local, item.time_zone);
    if (start === null || start >= to || (until !== null && start > until)) break;
    const end = start + item.duration_ms;
    if (end >= from)
      found.push({ item, recurrenceId: item.recurrence === null ? null : local, start, end });
  }
  return found;
}

export function agenda(items: readonly CalendarItem[], from: number, to: number): Occurrence[] {
  return items
    .flatMap((item) => occurrences(item, from, to))
    .sort((left, right) => left.start - right.start);
}

export function monthGrid(monthStart: number, firstDay: number): number[] {
  const first = new Date(monthStart);
  const year = first.getFullYear();
  const month = first.getMonth();
  const lead = (first.getDay() - firstDay + 7) % 7;
  const length = new Date(year, month + 1, 0).getDate();
  const weeks = Math.ceil((lead + length) / 7);
  return Array.from({ length: weeks * 7 }, (_, index) =>
    new Date(year, month, 1 - lead + index).getTime()
  );
}

export function occursOn(occurrence: Occurrence, day: number): boolean {
  const next = startOfDay(day, 1);
  return occurrence.start < next && Math.max(occurrence.end, occurrence.start + 1) > day;
}

export interface CalendarDraft {
  title: string;
  description: string;
  location: string;
  start: number;
  end: number;
  allDay: boolean;
  frequency: Frequency | null;
  until: string | null;
}

export function buildEvent(
  draft: CalendarDraft,
  base: Record<string, unknown> | null,
  uid: string,
  now: number,
  timeZone: string
): Record<string, unknown> {
  return buildCalendarEvent(
    {
      title: draft.title,
      description: draft.description,
      location: draft.location,
      start: epochToLocal(draft.start),
      duration_ms: draft.end - draft.start,
      all_day: draft.allDay,
      frequency: draft.frequency,
      until: draft.until,
    },
    base,
    uid,
    now,
    timeZone
  );
}
