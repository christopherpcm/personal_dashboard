/**
 * Habit domain (plan.md §6.6): frequency model, wire schemas, and the pure
 * streak/stats engine shared by the API (authoritative) and the frontend.
 *
 * Frequency semantics [Phase 5 decisions]:
 * - `daily`        — scheduled every day; streaks count consecutive days.
 * - `weekdays`     — scheduled only on the listed weekdays (0=Sun … 6=Sat).
 *                    Non-scheduled days neither count nor break a streak
 *                    (a Mon–Fri habit is not broken by the weekend).
 * - `timesPerWeek` — flexible "N days per week"; any day counts. Streaks are
 *                    measured in SATISFIED WEEKS (Monday-start), unit `weeks`.
 * - Pending grace: "today not yet checked" never breaks the current streak;
 *   for `timesPerWeek` the in-progress week gets the same grace.
 * - A day counts as completed when value > 0 AND (no quantityGoal OR
 *   value >= quantityGoal). Un-checkin = the log row is deleted (value 0).
 *
 * All date-only values are ISO `YYYY-MM-DD` strings; math is done in UTC so
 * the results are independent of the server's timezone. Callers pass their
 * local "today" explicitly where it matters.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Date-only helpers (ISO YYYY-MM-DD, UTC math — no external deps)
// ---------------------------------------------------------------------------

export type IsoDate = string;

export const isoDateSchema = z.iso.date();

export function isoDateToUtc(date: IsoDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function utcToIsoDate(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

/** Today as an ISO date in UTC (fallback when the client sends no `today`). */
export function todayUtc(now = new Date()): IsoDate {
  return utcToIsoDate(now);
}

export function addDaysIso(date: IsoDate, days: number): IsoDate {
  const d = isoDateToUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return utcToIsoDate(d);
}

/** Day of week for an ISO date: 0=Sunday … 6=Saturday. */
export function weekdayOf(date: IsoDate): number {
  return isoDateToUtc(date).getUTCDay();
}

/** Monday-start week bucket used for `timesPerWeek` streaks. */
export function mondayWeekStart(date: IsoDate): IsoDate {
  const dow = weekdayOf(date); // 0=Sun … 6=Sat
  return addDaysIso(date, -((dow + 6) % 7));
}

/** Day of month, 1-based. */
function dayOfMonth(date: IsoDate): number {
  return Number(date.slice(8, 10));
}

/** First day of the month containing `date`. */
function firstOfMonth(date: IsoDate): IsoDate {
  return `${date.slice(0, 7)}-01`;
}

// ---------------------------------------------------------------------------
// Frequency
// ---------------------------------------------------------------------------

export const habitFrequencySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('daily') }),
  z.object({
    type: z.literal('timesPerWeek'),
    times: z.number().int().min(1).max(7),
  }),
  z.object({
    type: z.literal('weekdays'),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((arr) => new Set(arr).size === arr.length, 'weekdays must be unique'),
  }),
]);
export type HabitFrequency = z.infer<typeof habitFrequencySchema>;

/** Is the habit scheduled on `date`? (`timesPerWeek`: any day is fair game.) */
export function isScheduledOn(frequency: HabitFrequency, date: IsoDate): boolean {
  if (frequency.type === 'weekdays') return frequency.weekdays.includes(weekdayOf(date));
  return true;
}

/**
 * Does a log value count as a completed check-in?
 * value > 0 AND (no goal OR value >= goal).
 */
export function dayCounts(
  value: number | null | undefined,
  quantityGoal: number | null | undefined,
): boolean {
  if (value === null || value === undefined || value <= 0) return false;
  if (quantityGoal === null || quantityGoal === undefined || quantityGoal <= 0) return true;
  return value >= quantityGoal;
}

// ---------------------------------------------------------------------------
// Streaks
// ---------------------------------------------------------------------------

export interface StreakResult {
  current: number;
  best: number;
  /** `days` for daily/weekdays habits, `weeks` for timesPerWeek habits. */
  unit: 'days' | 'weeks';
}

/**
 * Compute current + best streak from the set of COMPLETED dates (dates that
 * already passed `dayCounts`). Frequency-aware; see the module header for the
 * exact rules. `today` is the caller's local date.
 */
export function computeStreaks(
  completedDates: Iterable<IsoDate>,
  frequency: HabitFrequency,
  today: IsoDate,
): StreakResult {
  const completed = new Set<IsoDate>();
  for (const d of completedDates) {
    if (d <= today) completed.add(d); // future check-ins never affect streaks
  }
  if (frequency.type === 'timesPerWeek') {
    return weeklyStreaks(completed, frequency.times, today);
  }
  return dailyStreaks(completed, frequency, today);
}

function dailyStreaks(
  completed: Set<IsoDate>,
  frequency: HabitFrequency,
  today: IsoDate,
): StreakResult {
  if (completed.size === 0) return { current: 0, best: 0, unit: 'days' };
  const min = [...completed].reduce((a, b) => (a < b ? a : b));

  // current: walk back from today; today gets pending grace when unchecked.
  let cursor = today;
  if (isScheduledOn(frequency, today) && !completed.has(today)) {
    cursor = addDaysIso(today, -1);
  }
  let current = 0;
  while (cursor >= min) {
    if (!isScheduledOn(frequency, cursor)) {
      cursor = addDaysIso(cursor, -1);
      continue;
    }
    if (!completed.has(cursor)) break;
    current += 1;
    cursor = addDaysIso(cursor, -1);
  }

  // best: longest run of completed scheduled days over all history. A reset
  // on (pending) today cannot shrink the max, so no grace logic is needed.
  let best = 0;
  let run = 0;
  for (let d = min; d <= today; d = addDaysIso(d, 1)) {
    if (!isScheduledOn(frequency, d)) continue;
    if (completed.has(d)) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  if (current > best) best = current;
  return { current, best, unit: 'days' };
}

function weeklyStreaks(completed: Set<IsoDate>, times: number, today: IsoDate): StreakResult {
  if (completed.size === 0) return { current: 0, best: 0, unit: 'weeks' };
  const perWeek = new Map<IsoDate, number>();
  for (const d of completed) {
    const wk = mondayWeekStart(d);
    perWeek.set(wk, (perWeek.get(wk) ?? 0) + 1);
  }
  const thisWeek = mondayWeekStart(today);
  const satisfied = (wk: IsoDate) => (perWeek.get(wk) ?? 0) >= times;

  // current: the in-progress week gets pending grace when not yet satisfied.
  let cursor = satisfied(thisWeek) ? thisWeek : addDaysIso(thisWeek, -7);
  let current = 0;
  while (satisfied(cursor)) {
    current += 1;
    cursor = addDaysIso(cursor, -7);
  }

  // best: longest run of consecutive satisfied weeks.
  const minWeek = [...perWeek.keys()].reduce((a, b) => (a < b ? a : b));
  let best = 0;
  let run = 0;
  for (let wk = minWeek; wk <= thisWeek; wk = addDaysIso(wk, 7)) {
    if (satisfied(wk)) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  if (current > best) best = current;
  return { current, best, unit: 'weeks' };
}

// ---------------------------------------------------------------------------
// Monthly completion rate
// ---------------------------------------------------------------------------

/**
 * Completion rate (0..1) for the month containing `today`, counting only days
 * up to and including `today`. Expected days:
 * - daily         → days elapsed in the month
 * - weekdays      → scheduled days elapsed in the month
 * - timesPerWeek  → times × daysElapsed ÷ 7 (pro-rated)
 * Capped at 1 (over-achieving never exceeds 100%).
 */
export function monthlyCompletionRate(
  completedDates: Iterable<IsoDate>,
  frequency: HabitFrequency,
  today: IsoDate,
): number {
  const first = firstOfMonth(today);
  let expected: number;
  if (frequency.type === 'daily') {
    expected = dayOfMonth(today);
  } else if (frequency.type === 'timesPerWeek') {
    expected = (frequency.times * dayOfMonth(today)) / 7;
  } else {
    expected = 0;
    for (let d = first; d <= today; d = addDaysIso(d, 1)) {
      if (isScheduledOn(frequency, d)) expected += 1;
    }
  }
  if (expected <= 0) return 0;
  let done = 0;
  for (const d of completedDates) {
    if (d >= first && d <= today) done += 1;
  }
  return Math.min(1, done / expected);
}

// ---------------------------------------------------------------------------
// Heatmap window (yearly heatmap = trailing 365 days ending today, 53 weeks)
// ---------------------------------------------------------------------------

export function heatmapWindow(today: IsoDate): { from: IsoDate; to: IsoDate } {
  return { from: addDaysIso(today, -364), to: today };
}

// ---------------------------------------------------------------------------
// Wire schemas (API shapes, camelCase)
// ---------------------------------------------------------------------------

export const habitSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  ownerUserId: z.string().min(1),
  name: z.string().min(1),
  frequency: habitFrequencySchema,
  quantityGoal: z.number().nullable(),
  icon: z.string().nullable(),
  archivedAt: z.string().nullable(),
});
export type HabitWire = z.infer<typeof habitSchema>;

export const habitLogSchema = z.object({
  id: z.uuid(),
  habitId: z.uuid(),
  logDate: isoDateSchema,
  value: z.number().nullable(),
  note: z.string().nullable(),
});
export type HabitLogWire = z.infer<typeof habitLogSchema>;

export const createHabitInput = z.object({
  name: z.string().trim().min(1).max(120),
  frequency: habitFrequencySchema.default({ type: 'daily' }),
  quantityGoal: z.number().positive().max(1_000_000).optional(),
  icon: z.string().max(16).optional(),
});
export type CreateHabitInput = z.infer<typeof createHabitInput>;

export const updateHabitInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  frequency: habitFrequencySchema.optional(),
  quantityGoal: z.number().positive().max(1_000_000).nullable().optional(),
  icon: z.string().max(16).nullable().optional(),
});
export type UpdateHabitInput = z.infer<typeof updateHabitInput>;

/** POST /v1/habits/:id/checkin — value 0 removes the log (un-checkin). */
export const habitCheckinInput = z.object({
  date: isoDateSchema,
  value: z.number().min(0).max(1_000_000).default(1),
  note: z.string().max(1000).optional(),
});
export type HabitCheckinInput = z.infer<typeof habitCheckinInput>;

/** Query params for GET /v1/habits/:id/stats (client passes its local today). */
export const habitStatsQuery = z.object({
  today: isoDateSchema.optional(),
});

/** Query params for GET /v1/habits/logs. */
export const habitLogsQuery = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
});

/** Response of GET /v1/habits/:id/stats. */
export interface HabitStats {
  habitId: string;
  today: IsoDate;
  currentStreak: number;
  bestStreak: number;
  streakUnit: 'days' | 'weeks';
  /** 0..1 for the month containing `today`. */
  monthlyRate: number;
  /** Days meeting the completion rule, all time. */
  totalCheckins: number;
  /** Raw log values for the trailing 365 days: date → value. */
  heatmap: Record<IsoDate, number>;
}
