/**
 * RRULE helpers for recurring tasks (plan.md §4 / §6.1).
 *
 * The rule string lives on `tasks.recurrence_rrule`; `tasks.due_at` always
 * holds the CURRENT (next pending) occurrence instant. Completing or skipping
 * one occurrence writes a `task_occurrences` row and advances `due_at`:
 *
 * - `repeat_from = 'due'`        → next occurrence comes from the rule chain,
 *                                  anchored at the occurrence that was acted on.
 * - `repeat_from = 'completion'` → next occurrence is computed from the
 *                                  completion instant (rule re-anchored there),
 *                                  keeping the original due time-of-day.
 *
 * All expansion is done in UTC on the stored instants. (Floating/fixed-zone
 * display nuances are a frontend concern; see plan.md §4 date convention.)
 */
import * as rrulePkg from 'rrule';
import type { RRule as RRuleClass } from 'rrule';

// rrule ships a CJS `main` without an `exports` map. Under Node ESM (tsx dev
// server, seed CLI) its named exports are not statically analyzable, so the
// class arrives on the namespace `default`; bundlers/vitest resolve the ESM
// `module` build where the named export exists. Support both.
const { RRule } = (rrulePkg as unknown as { default?: typeof rrulePkg }).default ?? rrulePkg;

export type RepeatFrom = 'due' | 'completion';

/** Strip an optional leading "RRULE:" prefix so both forms are accepted. */
function normalizeRuleText(rruleText: string): string {
  return rruleText.trim().replace(/^RRULE:/i, '');
}

/** Build an RRule anchored at `dtstart`. Throws on malformed rule text. */
export function buildRule(rruleText: string, dtstart: Date): RRuleClass {
  const options = RRule.parseString(normalizeRuleText(rruleText));
  options.dtstart = dtstart;
  return new RRule(options);
}

/** True when the rule text parses to a usable rule. Used for input validation. */
export function isValidRrule(rruleText: string): boolean {
  try {
    const options = RRule.parseString(normalizeRuleText(rruleText));
    // parseString is lenient (unknown parts are dropped) — require a real FREQ.
    if (typeof options.freq !== 'number') return false;
    const probe = new RRule({ ...options, dtstart: new Date(Date.UTC(2020, 0, 1)) });
    probe.after(new Date(Date.UTC(2020, 0, 1)), true);
    return true;
  } catch {
    return false;
  }
}

/** UTC calendar-date key ("YYYY-MM-DD") identifying one occurrence. */
export function occurrenceDateKey(occurrence: Date): string {
  const iso = occurrence.toISOString();
  return iso.slice(0, 10);
}

/**
 * Occurrences of `rruleText` (anchored at `dtstart`) inside
 * [windowStart, windowEnd], inclusive, capped at `limit`.
 */
export function expandOccurrences(
  rruleText: string,
  dtstart: Date,
  windowStart: Date,
  windowEnd: Date,
  limit = 62,
): Date[] {
  const rule = buildRule(rruleText, dtstart);
  const dates = rule.between(windowStart, windowEnd, true);
  return dates.slice(0, limit);
}

/** First occurrence strictly after `after`, or null when the rule is exhausted. */
export function nextOccurrenceAfter(
  rruleText: string,
  dtstart: Date,
  after: Date,
): Date | null {
  const rule = buildRule(rruleText, dtstart);
  return rule.after(after, false);
}

/** Copy the UTC time-of-day of `timeSource` onto the UTC date of `date`. */
export function withUtcTimeOfDay(date: Date, timeSource: Date): Date {
  const result = new Date(date);
  result.setUTCHours(
    timeSource.getUTCHours(),
    timeSource.getUTCMinutes(),
    timeSource.getUTCSeconds(),
    timeSource.getUTCMilliseconds(),
  );
  return result;
}

export interface AdvanceInput {
  rruleText: string;
  repeatFrom: RepeatFrom;
  /** Current due instant (the occurrence chain anchor). */
  dueAt: Date;
  /** The occurrence instant that was completed/skipped. */
  occurrence: Date;
  /** When the user completed it (ignored for repeat_from='due' and for skips). */
  completedAt: Date;
  /** Occurrence date keys already completed/skipped — never advance onto one. */
  excludedDateKeys?: ReadonlySet<string>;
}

/**
 * The next pending due instant after acting on one occurrence, or null when
 * the rule is exhausted (caller should mark the task done).
 */
export function advanceDueDate(input: AdvanceInput): Date | null {
  const excluded = input.excludedDateKeys ?? new Set<string>();
  const anchor =
    input.repeatFrom === 'completion' ? input.completedAt : input.dueAt;
  const after =
    input.repeatFrom === 'completion' ? input.completedAt : input.occurrence;

  let candidate = nextOccurrenceAfter(input.rruleText, anchor, after);
  // Never land on an occurrence date that already has a completed/skipped row.
  for (let i = 0; candidate !== null && i < 1000; i += 1) {
    const adjusted =
      input.repeatFrom === 'completion'
        ? withUtcTimeOfDay(candidate, input.dueAt)
        : candidate;
    if (!excluded.has(occurrenceDateKey(adjusted))) return adjusted;
    candidate = nextOccurrenceAfter(input.rruleText, anchor, candidate);
  }
  return null;
}
