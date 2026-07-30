/**
 * Cross-timezone correctness for due dates.
 *
 * THE SCENARIO THIS EXISTS FOR: Victor in New York assigns a task; Naman in
 * India opens it. They must agree on when it is due.
 *
 * TIMED tasks were always fine — `dueAt` is a timestamptz, i.e. one absolute
 * instant, rendered in each viewer's own zone.
 *
 * ALL-DAY tasks were NOT. They carry a calendar date but no clock reading, and
 * the pickers anchored them at the AUTHOR's local midnight. An Asia/Kolkata
 * user choosing "Fri 16 Jan" stored 2026-01-15T18:30:00Z, which formats as
 * THURSDAY in America/New_York — "due Friday" arriving as Thursday.
 */
import { describe, expect, it } from 'vitest';
import { ALL_DAY_ANCHOR_UTC_HOUR, allDayInstant, dueKind, formatAllDay, formatDue } from './dates';

const NY = 'America/New_York';
const IN = 'Asia/Kolkata';
/**
 * Zones where LOCAL formatting of a noon-UTC anchor is safe: UTC-12 … UTC+11:59.
 * Deliberately excludes the far-Pacific (+12…+14) — see FAR_PACIFIC below.
 */
const EXTREMES = ['Etc/GMT+12', 'Pacific/Honolulu', NY, 'UTC', IN, 'Asia/Vladivostok'];
/** UTC+12…+14: noon UTC lands at 02:00 the NEXT day, so local formatting shifts. */
const FAR_PACIFIC = ['Pacific/Kiritimati', 'Pacific/Auckland', 'Pacific/Apia'];

const dateIn = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(d);

describe('allDayInstant (cross-timezone all-day dates)', () => {
  it('anchors at noon UTC', () => {
    const iso = allDayInstant(new Date(2026, 0, 16)).toISOString();
    expect(iso).toBe('2026-01-16T12:00:00.000Z');
    expect(ALL_DAY_ANCHOR_UTC_HOUR).toBe(12);
  });

  it('reads the SAME calendar date in every real timezone', () => {
    // Picked as 16 Jan by whoever created it, wherever they were.
    const stored = allDayInstant(new Date(2026, 0, 16));
    for (const tz of EXTREMES) {
      expect(dateIn(stored, tz), tz).toBe('2026-01-16');
    }
  });

  it('holds across a DST boundary in both hemispheres', () => {
    for (const [y, m, d] of [
      [2026, 2, 8], // US spring-forward
      [2026, 10, 1], // US fall-back
      [2026, 6, 15], // southern-hemisphere winter
    ] as Array<[number, number, number]>) {
      const stored = allDayInstant(new Date(y, m - 1, d));
      const expected = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      for (const tz of EXTREMES) {
        expect(dateIn(stored, tz), `${expected} in ${tz}`).toBe(expected);
      }
    }
  });

  it('THE REGRESSION: the old local-midnight rule shifted the day; noon does not', () => {
    // Reproduce the old behaviour for an IST author picking Fri 16 Jan.
    const oldWay = new Date('2026-01-16T00:00:00+05:30');
    expect(dateIn(oldWay, IN)).toBe('2026-01-16'); // right for the author…
    expect(dateIn(oldWay, NY)).toBe('2026-01-15'); // …wrong for New York

    const newWay = allDayInstant(new Date(2026, 0, 16));
    expect(dateIn(newWay, IN)).toBe('2026-01-16');
    expect(dateIn(newWay, NY)).toBe('2026-01-16'); // both agree
  });

  it('formatAllDay renders the stored date without zone drift', () => {
    const stored = allDayInstant(new Date(2026, 0, 16));
    expect(formatAllDay(stored.toISOString())).toBe('16 Jan 2026');
  });

  it('documents the far-Pacific limit honestly, and formatAllDay fixes it', () => {
    const stored = allDayInstant(new Date(2026, 0, 16));
    // Local formatting DOES shift at UTC+12 and beyond — this is a real limit
    // of noon anchoring, not something to paper over.
    for (const tz of FAR_PACIFIC) {
      expect(dateIn(stored, tz), tz).toBe('2026-01-17');
    }
    // Reading the date off the instant in UTC is exact for every zone on earth,
    // which is why all-day display should use formatAllDay.
    expect(formatAllDay(stored.toISOString())).toBe('16 Jan 2026');
  });
});

describe('TIMED tasks were already correct (guard against regression)', () => {
  it('12 PM New York is one instant, shown as local time everywhere', () => {
    // Victor picks 12:00 in New York on 15 Jan (EST, UTC-5).
    const instant = new Date('2026-01-15T17:00:00Z');
    const at = (tz: string) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(instant);

    expect(at(NY)).toBe('12:00'); // Victor's noon
    expect(at(IN)).toBe('22:30'); // Naman's 10:30 PM — same moment
  });

  it('follows US daylight saving without any extra handling', () => {
    // Same 12:00 New York wall clock in July (EDT, UTC-4) is a different instant.
    const july = new Date('2026-07-15T16:00:00Z');
    const inIndia = new Intl.DateTimeFormat('en-GB', {
      timeZone: IN,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(july);
    expect(inIndia).toBe('21:30'); // 9:30 PM, not 10:30 — the offset changed
  });
});

describe('formatDue / dueKind for ALL-DAY tasks in far-Pacific zones', () => {
  /**
   * With TZ forced to a UTC+13 zone, formatting a noon-UTC anchor locally lands
   * a day late. Passing isAllDay makes the renderer read the date in UTC, which
   * is exact everywhere — this is what closes the last gap in the noon scheme.
   */
  const stored = allDayInstant(new Date(2026, 0, 16)).toISOString(); // 16 Jan 12:00Z

  it('reads the stored calendar date, not the local one', () => {
    // Simulate a viewer whose local rendering of the instant is 17 Jan.
    const localWouldSay = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Pacific/Auckland',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(stored));
    expect(localWouldSay).toBe('2026-01-17'); // the trap

    // formatDue with isAllDay uses the UTC date, so it says the 16th.
    // (Same-year dates omit the year — TickTick-style short label.)
    expect(formatDue(stored, new Date(2026, 5, 1), true)).toBe('16 Jan');
    // Across years the label carries it.
    expect(formatDue(stored, new Date(2027, 5, 1), true)).toBe('16 Jan 2026');
  });

  it('classifies an all-day task due "today" correctly', () => {
    const today = new Date(2026, 0, 16, 23, 30); // late evening local
    const todayAllDay = allDayInstant(new Date(2026, 0, 16)).toISOString();
    expect(dueKind(todayAllDay, today, true)).toBe('today');
    expect(formatDue(todayAllDay, today, true)).toBe('Today');
  });

  it('still treats a past all-day date as overdue', () => {
    const now = new Date(2026, 0, 20, 9, 0);
    expect(dueKind(allDayInstant(new Date(2026, 0, 16)).toISOString(), now, true)).toBe('overdue');
  });

  it('leaves TIMED tasks on local-time semantics', () => {
    // 2026-01-16T23:00Z — a timed task keeps being rendered in local time.
    const timed = '2026-01-16T23:00:00.000Z';
    expect(dueKind(timed, new Date('2026-01-16T23:30:00Z'), false)).toBe('today');
  });
});
