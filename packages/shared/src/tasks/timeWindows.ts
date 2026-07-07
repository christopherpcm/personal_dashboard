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
