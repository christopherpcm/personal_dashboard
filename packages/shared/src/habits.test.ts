/**
 * Streak / rate engine unit tests (plan.md §12 + Phase 5 gate):
 * - today-not-yet-checked doesn't break the current streak
 * - frequency-aware gaps (weekdays habit not broken by weekends)
 * - month boundaries
 * - best vs current
 * - timesPerWeek week-unit streaks with in-progress-week grace
 */
import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  computeStreaks,
  dayCounts,
  heatmapWindow,
  isScheduledOn,
  mondayWeekStart,
  monthlyCompletionRate,
  weekdayOf,
  type HabitFrequency,
} from './habits';

const daily: HabitFrequency = { type: 'daily' };
const monToFri: HabitFrequency = { type: 'weekdays', weekdays: [1, 2, 3, 4, 5] };
const tueThu: HabitFrequency = { type: 'weekdays', weekdays: [2, 4] };
const threePerWeek: HabitFrequency = { type: 'timesPerWeek', times: 3 };

// Fixed anchor: 2026-07-06 is a Monday, 2026-07-04/05 are Sat/Sun.
const MON = '2026-07-06';

describe('date helpers', () => {
  it('addDaysIso crosses month and leap boundaries', () => {
    expect(addDaysIso('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDaysIso('2024-02-28', 1)).toBe('2024-02-29'); // leap year
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28'); // non-leap
    expect(addDaysIso('2025-12-31', 1)).toBe('2026-01-01');
  });

  it('weekdayOf / mondayWeekStart', () => {
    expect(weekdayOf(MON)).toBe(1);
    expect(weekdayOf('2026-07-05')).toBe(0); // Sunday
    expect(mondayWeekStart(MON)).toBe(MON);
    expect(mondayWeekStart('2026-07-12')).toBe(MON); // Sunday belongs to Monday's week
    expect(mondayWeekStart('2026-07-13')).toBe('2026-07-13');
  });

  it('heatmapWindow spans a trailing 365 days', () => {
    const { from, to } = heatmapWindow(MON);
    expect(to).toBe(MON);
    expect(from).toBe('2025-07-07');
  });
});

describe('dayCounts (quantity goal rule)', () => {
  it('counts any positive value without a goal', () => {
    expect(dayCounts(1, null)).toBe(true);
    expect(dayCounts(0.5, undefined)).toBe(true);
  });
  it('requires value >= goal when a goal is set', () => {
    expect(dayCounts(7, 8)).toBe(false);
    expect(dayCounts(8, 8)).toBe(true);
    expect(dayCounts(9, 8)).toBe(true);
  });
  it('zero / null values never count', () => {
    expect(dayCounts(0, null)).toBe(false);
    expect(dayCounts(null, 3)).toBe(false);
    expect(dayCounts(undefined, null)).toBe(false);
  });
});

describe('isScheduledOn', () => {
  it('daily and timesPerWeek are scheduled every day', () => {
    expect(isScheduledOn(daily, '2026-07-05')).toBe(true);
    expect(isScheduledOn(threePerWeek, '2026-07-05')).toBe(true);
  });
  it('weekdays only on listed days', () => {
    expect(isScheduledOn(monToFri, MON)).toBe(true);
    expect(isScheduledOn(monToFri, '2026-07-05')).toBe(false); // Sunday
    expect(isScheduledOn(tueThu, MON)).toBe(false);
  });
});

describe('daily streaks', () => {
  it('empty history -> 0/0', () => {
    expect(computeStreaks([], daily, MON)).toEqual({ current: 0, best: 0, unit: 'days' });
  });

  it('today not yet checked does NOT break the current streak (grace)', () => {
    const completed = ['2026-07-03', '2026-07-04', '2026-07-05']; // Fri..Sun, today Mon unchecked
    expect(computeStreaks(completed, daily, MON)).toEqual({ current: 3, best: 3, unit: 'days' });
  });

  it('checking today extends the streak', () => {
    const completed = ['2026-07-04', '2026-07-05', MON];
    expect(computeStreaks(completed, daily, MON).current).toBe(3);
  });

  it('a missed day before yesterday breaks the current streak', () => {
    const completed = ['2026-07-02', '2026-07-03', '2026-07-05']; // gap on the 4th, today unchecked
    const r = computeStreaks(completed, daily, MON);
    expect(r.current).toBe(1); // only the 5th
    expect(r.best).toBe(2); // 2nd..3rd
  });

  it('yesterday missed and today unchecked -> current 0', () => {
    const completed = ['2026-07-03', '2026-07-04']; // Sun missed, Mon unchecked
    expect(computeStreaks(completed, daily, MON).current).toBe(0);
  });

  it('best remembers an older longer run than the current one', () => {
    const completed = [
      '2026-06-01',
      '2026-06-02',
      '2026-06-03',
      '2026-06-04',
      '2026-06-05', // best run: 5
      '2026-07-05',
      MON, // current run: 2
    ];
    expect(computeStreaks(completed, daily, MON)).toEqual({ current: 2, best: 5, unit: 'days' });
  });

  it('streaks run across month boundaries', () => {
    const completed = ['2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02'];
    const r = computeStreaks(completed, daily, '2026-07-02');
    expect(r.current).toBe(4);
    expect(r.best).toBe(4);
  });

  it('future-dated check-ins are ignored', () => {
    const completed = [MON, addDaysIso(MON, 1), addDaysIso(MON, 2)];
    expect(computeStreaks(completed, daily, MON).current).toBe(1);
  });
});

describe('weekdays streaks (frequency-aware gaps)', () => {
  it('weekend does not break a Mon-Fri habit', () => {
    // Thu 2 + Fri 3 checked, Sat/Sun unscheduled, today Mon unchecked (grace)
    const completed = ['2026-07-02', '2026-07-03'];
    expect(computeStreaks(completed, monToFri, MON)).toEqual({
      current: 2,
      best: 2,
      unit: 'days',
    });
  });

  it('weekend + checked Monday continues the streak', () => {
    const completed = ['2026-07-02', '2026-07-03', MON];
    expect(computeStreaks(completed, monToFri, MON).current).toBe(3);
  });

  it('a missed SCHEDULED day breaks the streak', () => {
    // Wed 1 checked, Thu 2 missed, Fri 3 checked; today Mon unchecked
    const completed = ['2026-07-01', '2026-07-03'];
    const r = computeStreaks(completed, monToFri, MON);
    expect(r.current).toBe(1);
    expect(r.best).toBe(1);
  });

  it('sparse schedules (Tue/Thu) skip all other days', () => {
    // Tue 2026-06-30 + Thu 2026-07-02 checked; today Mon (not scheduled)
    const completed = ['2026-06-30', '2026-07-02'];
    expect(computeStreaks(completed, tueThu, MON).current).toBe(2);
  });

  it('check-ins on non-scheduled days do not extend the streak', () => {
    // Only a Sunday check-in for a Mon-Fri habit
    const completed = ['2026-07-05'];
    expect(computeStreaks(completed, monToFri, MON)).toEqual({
      current: 0,
      best: 0,
      unit: 'days',
    });
  });
});

describe('timesPerWeek streaks (week units)', () => {
  it('reports in weeks and grants grace to the in-progress week', () => {
    // Prior week (Jun 29 - Jul 5): Mon/Wed/Fri -> satisfied.
    // Current week: only Monday so far -> pending, must not break.
    const completed = ['2026-06-29', '2026-07-01', '2026-07-03', MON];
    expect(computeStreaks(completed, threePerWeek, MON)).toEqual({
      current: 1,
      best: 1,
      unit: 'weeks',
    });
  });

  it('current week counts once satisfied', () => {
    const completed = [
      '2026-06-29',
      '2026-07-01',
      '2026-07-03', // prior week satisfied
      MON,
      '2026-07-07',
      '2026-07-08', // current week satisfied by Wednesday
    ];
    expect(computeStreaks(completed, threePerWeek, '2026-07-08').current).toBe(2);
  });

  it('an unsatisfied FINISHED week breaks the run; best is remembered', () => {
    const completed = [
      // week of Jun 15: 3 check-ins -> satisfied
      '2026-06-15',
      '2026-06-17',
      '2026-06-19',
      // week of Jun 22: only 2 -> NOT satisfied
      '2026-06-22',
      '2026-06-24',
      // week of Jun 29: satisfied
      '2026-06-29',
      '2026-07-01',
      '2026-07-03',
    ];
    const r = computeStreaks(completed, threePerWeek, MON);
    expect(r.current).toBe(1); // only the week of Jun 29
    expect(r.best).toBe(1);
    expect(r.unit).toBe('weeks');
  });

  it('consecutive satisfied weeks accumulate', () => {
    const completed = [
      '2026-06-22',
      '2026-06-23',
      '2026-06-24',
      '2026-06-29',
      '2026-06-30',
      '2026-07-01',
    ];
    expect(computeStreaks(completed, threePerWeek, MON).current).toBe(2);
  });
});

describe('monthlyCompletionRate', () => {
  it('daily: completed / days elapsed', () => {
    const completed = ['2026-07-01', '2026-07-02', '2026-07-04'];
    expect(monthlyCompletionRate(completed, daily, '2026-07-06')).toBeCloseTo(3 / 6);
  });

  it('only counts the month of `today` (month boundary)', () => {
    const completed = ['2026-06-29', '2026-06-30', '2026-07-01'];
    expect(monthlyCompletionRate(completed, daily, '2026-07-02')).toBeCloseTo(1 / 2);
  });

  it('weekdays: expected = scheduled days elapsed', () => {
    // Jul 1 (Wed) .. Jul 6 (Mon): scheduled Mon-Fri days = 1,2,3,6 -> 4 expected
    const completed = ['2026-07-01', '2026-07-02'];
    expect(monthlyCompletionRate(completed, monToFri, MON)).toBeCloseTo(2 / 4);
  });

  it('timesPerWeek: pro-rated expectation, capped at 1', () => {
    // 6 days elapsed -> expected = 3 * 6/7 ≈ 2.571
    const completed = ['2026-07-01', '2026-07-02'];
    expect(monthlyCompletionRate(completed, threePerWeek, MON)).toBeCloseTo(2 / ((3 * 6) / 7));
    const overachiever = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05'];
    expect(monthlyCompletionRate(overachiever, threePerWeek, MON)).toBe(1);
  });

  it('no history -> 0', () => {
    expect(monthlyCompletionRate([], daily, MON)).toBe(0);
  });
});
