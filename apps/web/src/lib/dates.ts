import { format, isSameDay, isSameYear, isTomorrow, startOfDay } from 'date-fns';

export type DueKind = 'overdue' | 'today' | 'future';

/**
 * The calendar date an ALL-DAY task represents, as a LOCAL Date object.
 *
 * All-day dates are stored anchored at noon UTC, so the authoritative calendar
 * date is the UTC one. Reading it in UTC and rebuilding a local Date makes the
 * date exact in EVERY zone — including UTC+12…+14 (Auckland, Fiji, Kiritimati),
 * where formatting the raw instant locally would land a day late.
 */
function allDayLocalDate(dueAtIso: string): Date {
  const d = new Date(dueAtIso);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Pass `isAllDay` so the date is read in UTC rather than the viewer's zone. */
export function dueKind(dueAtIso: string, now = new Date(), isAllDay = false): DueKind {
  const due = isAllDay ? allDayLocalDate(dueAtIso) : new Date(dueAtIso);
  if (isSameDay(due, now)) return 'today';
  return due < startOfDay(now) ? 'overdue' : 'future';
}

/** TickTick-style short due label: "4 May", "Today", "Tomorrow", "19 May 2025". */
export function formatDue(dueAtIso: string, now = new Date(), isAllDay = false): string {
  const due = isAllDay ? allDayLocalDate(dueAtIso) : new Date(dueAtIso);
  if (isSameDay(due, now)) return 'Today';
  if (isTomorrow(due)) return 'Tomorrow';
  return isSameYear(due, now) ? format(due, 'd MMM') : format(due, 'd MMM yyyy');
}

// ---------------------------------------------------------------------------
// All-day anchoring
// ---------------------------------------------------------------------------

/**
 * UTC hour an ALL-DAY due date is anchored at.
 *
 * An all-day task has a calendar date but no clock reading, while `dueAt` is a
 * timestamptz — an instant. Something must pick the instant, and that pick
 * decides whether everyone sees the same date.
 *
 * Anchoring at the AUTHOR's local midnight (what this app used to do) makes the
 * date drift westward: a user in Asia/Kolkata choosing "Fri 16 Jan" stored
 * 2026-01-15T18:30:00Z, which formats as THURSDAY the 15th in
 * America/New_York. "Due Friday" showed up as Thursday for a US colleague —
 * precisely the cross-timezone confusion we want to eliminate.
 *
 * Noon UTC sits 12h from either boundary, so every zone from UTC-12 to
 * UTC+11:59 formats it as the same calendar date. That covers the Americas,
 * EMEA and Asia — including the New York / India pair this was reported for.
 *
 * It is NOT universal: the far-Pacific zones at UTC+12…+14 (Kiritimati, Samoa,
 * Tonga, NZ in DST) read noon UTC as 02:00 the NEXT day. For those, read the
 * date off the stored instant in UTC via formatAllDay/allDayDateKey rather than
 * formatting in local time. Verified by test — an earlier version of this
 * comment claimed UTC+14 and was wrong.
 *
 * NOTE: mirrored in packages/shared/src/tasks/timeWindows.ts for server-side
 * use (the migration). apps/web intentionally has no @flowtick/shared
 * dependency, so the constant is duplicated rather than the boundary broken.
 */
export const ALL_DAY_ANCHOR_UTC_HOUR = 12;

/**
 * Instant to store for an all-day task on the calendar date `picked`
 * represents in the user's OWN zone. Reads Y/M/D locally, re-anchors to noon UTC.
 */
export function allDayInstant(picked: Date): Date {
  return new Date(
    Date.UTC(picked.getFullYear(), picked.getMonth(), picked.getDate(), ALL_DAY_ANCHOR_UTC_HOUR),
  );
}

/**
 * Format an all-day due date. Reads the calendar date straight off the stored
 * instant in UTC, so it never shifts with the viewer's zone.
 */
export function formatAllDay(dueAtIso: string): string {
  return format(allDayLocalDate(dueAtIso), 'd MMM yyyy');
}
