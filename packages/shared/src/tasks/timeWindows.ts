/**
 * Timezone-aware day boundaries for the smart-list views (Today / Next 7).
 *
 * The API receives an IANA `tz` from the client and compares `due_at`
 * (timestamptz) against UTC instants of the viewer's local midnights. Uses
 * Intl only — no timezone database dependency on the server.
 */

/** Offset (ms) of `tz` from UTC at instant `at`. Positive east of UTC. */
export function timeZoneOffsetMs(tz: string, at: Date): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const part of dtf.formatToParts(at)) parts[part.type] = part.value;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    parts.hour === '24' ? 0 : Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** True when `tz` is a resolvable IANA timezone name. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * UTC instant of the START of the viewer-local day `plusDays` from today.
 * `startOfDayUtc(tz, now, 0)` = local midnight this morning.
 */
export function startOfDayUtc(tz: string, now: Date, plusDays = 0): Date {
  const offset = timeZoneOffsetMs(tz, now);
  const local = new Date(now.getTime() + offset);
  const localMidnightAsUtc = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() + plusDays,
  );
  let utc = localMidnightAsUtc - offset;
  // Refine once for DST transitions between `now` and the target midnight.
  utc -= timeZoneOffsetMs(tz, new Date(utc)) - offset;
  return new Date(utc);
}

/**
 * UTC instant of the END of the viewer-local day `plusDays` from today
 * (last millisecond, so `due_at <= end` is an inclusive day check).
 */
export function endOfDayUtc(tz: string, now: Date, plusDays = 0): Date {
  return new Date(startOfDayUtc(tz, now, plusDays + 1).getTime() - 1);
}

const DAY_MS = 24 * 3600 * 1000;

/** Milliseconds since the viewer-local midnight for instant `at`. */
export function localTimeOfDayMs(tz: string, at: Date): number {
  const local = at.getTime() + timeZoneOffsetMs(tz, at);
  return ((local % DAY_MS) + DAY_MS) % DAY_MS;
}

/**
 * UTC instant of viewer-local calendar date `dateKey` ("YYYY-MM-DD") at
 * `timeOfDayMs` past local midnight. Used by bulk Postpone: land on a chosen
 * local date while preserving each task's local time-of-day.
 */
export function utcInstantForLocalDate(tz: string, dateKey: string, timeOfDayMs: number): Date {
  const [y, m, d] = dateKey.split('-').map(Number) as [number, number, number];
  // Local wall-clock target encoded as if it were UTC, then shift by offset.
  const wallClock = Date.UTC(y, m - 1, d) + timeOfDayMs;
  let utc = wallClock - timeZoneOffsetMs(tz, new Date(wallClock));
  // Refine once in case the first guess crossed a DST transition.
  utc = wallClock - timeZoneOffsetMs(tz, new Date(utc));
  return new Date(utc);
}

// ---------------------------------------------------------------------------
// All-day anchoring
// ---------------------------------------------------------------------------

/**
 * The UTC hour an ALL-DAY due date is anchored at.
 *
 * An all-day task carries no clock reading — only a calendar date — but
 * `due_at` is a `timestamptz`, i.e. an instant. Something has to choose the
 * instant, and that choice decides whether everyone agrees on the date.
 *
 * Anchoring at the AUTHOR's local midnight (what the pickers used to do) makes
 * the date drift: a user in Asia/Kolkata picking "Fri 16 Jan" stored
 * 2026-01-15T18:30:00Z, which renders as THURSDAY the 15th in America/New_York.
 * "Due Friday" showed up as Thursday for a colleague — exactly the cross-
 * timezone confusion the feature is supposed to avoid.
 *
 * Noon UTC is the fix for every zone from UTC-12 to UTC+11:59 — the Americas,
 * EMEA and Asia, including the New York / India pair this was reported for.
 *
 * It is NOT universal: UTC+12…+14 (Kiritimati, Samoa, Tonga, NZ in DST) read
 * noon UTC as 02:00 the NEXT day. Read the date off the instant in UTC
 * (allDayDateKey) for those rather than formatting locally.
 */
export const ALL_DAY_ANCHOR_UTC_HOUR = 12;

/**
 * Instant to store for an all-day task due on the calendar date that `picked`
 * represents IN THE PICKER'S OWN ZONE. Pass the `Date` the UI produced (whose
 * local Y/M/D is what the user seleced); the year/month/day are read off it
 * locally and re-anchored to {@link ALL_DAY_ANCHOR_UTC_HOUR} UTC.
 */
export function allDayInstant(picked: Date): Date {
  return new Date(
    Date.UTC(
      picked.getFullYear(),
      picked.getMonth(),
      picked.getDate(),
      ALL_DAY_ANCHOR_UTC_HOUR,
    ),
  );
}

/**
 * Re-anchor an all-day instant that may have been written under the old
 * local-midnight rule. Reads the calendar date in `tz` (the author's zone, when
 * known) and returns the noon-anchored equivalent; already-anchored values are
 * returned unchanged.
 */
export function reanchorAllDay(stored: Date, tz = 'UTC'): Date {
  if (stored.getUTCHours() === ALL_DAY_ANCHOR_UTC_HOUR) return stored;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(stored); // en-CA => YYYY-MM-DD
  const [y, m, d] = parts.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d, ALL_DAY_ANCHOR_UTC_HOUR));
}

/** Calendar date (YYYY-MM-DD) an all-day instant represents, zone-independent. */
export function allDayDateKey(stored: Date): string {
  return stored.toISOString().slice(0, 10);
}

/**
 * Hour-of-day (0-23) that `at` falls on in `tz`. Needed by the daily-digest job
 * to answer "is it 8am where this person is?" without a timezone database — the
 * server's own clock is irrelevant to that question.
 */
export function hourInZone(tz: string, at: Date): number {
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: '2-digit',
    hour12: false,
  }).format(at);
  const n = Number(hour);
  // Intl can render midnight as "24" in some locales/zones.
  return Number.isFinite(n) ? n % 24 : 0;
}
