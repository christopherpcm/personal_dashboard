/**
 * Date helpers for KPI computation (plan.md §9). All "local day" math is done
 * relative to a client tz offset (minutes EAST of UTC) so day/week buckets line
 * up with the viewer's calendar, exactly like focusDb.stats does in SQL.
 *
 * A "day key" is an ISO `YYYY-MM-DD` string. Instants are compared in UTC.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The local calendar day (YYYY-MM-DD) an instant falls on for this offset. */
export function localDayKey(instant: Date, tzOffsetMinutes: number): string {
  return new Date(instant.getTime() + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

/** The UTC instant of local midnight starting `dayKey` for this offset. */
export function startOfLocalDayUtc(dayKey: string, tzOffsetMinutes: number): Date {
  return new Date(Date.parse(`${dayKey}T00:00:00.000Z`) - tzOffsetMinutes * 60_000);
}

/**
 * Exclusive upper bound instant for "as of the end of local day `dayKey`" —
 * i.e. local midnight starting the NEXT day. Use with `<` (strictly before).
 */
export function endOfLocalDayUtc(dayKey: string, tzOffsetMinutes: number): Date {
  return startOfLocalDayUtc(addDaysKey(dayKey, 1), tzOffsetMinutes);
}

/** Add `n` days to a day key (UTC-safe). */
export function addDaysKey(dayKey: string, n: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Inclusive list of day keys from `fromKey` to `toKey`. */
export function enumerateDayKeys(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  let cursor = fromKey;
  // guard against pathological ranges (max ~2 years of daily points)
  for (let i = 0; cursor <= toKey && i < 800; i++) {
    out.push(cursor);
    cursor = addDaysKey(cursor, 1);
  }
  return out;
}

/** Monday-start week key for a day key (matches focus/habit week bucketing). */
export function mondayWeekKey(dayKey: string): string {
  const dow = new Date(`${dayKey}T00:00:00.000Z`).getUTCDay(); // 0=Sun..6=Sat
  return addDaysKey(dayKey, -((dow + 6) % 7));
}

/** Whole days between two instants (can be fractional). */
export function daysBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / DAY_MS;
}

/** Hours between two instants. */
export function hoursBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / (60 * 60 * 1000);
}

/** Number of local days spanned by [from,to] inclusive (>=1). */
export function daySpan(fromKey: string, toKey: string): number {
  return Math.max(1, Math.round(daysBetween(startOfLocalDayUtc(fromKey, 0), startOfLocalDayUtc(toKey, 0))) + 1);
}
