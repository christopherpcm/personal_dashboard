/**
 * Pure unit tests for the auto-scheduling engine (no DB). Exercise packing into
 * working hours, busy-block avoidance, deterministic ordering, due-date limits,
 * grid snapping, weekday exclusion, "never in the past", and hash stability.
 */
import { describe, expect, it } from 'vitest';
import { proposalHashOf, type TaskPriority } from '@flowtick/shared';
import {
  planSchedule,
  type BusyInterval,
  type PlannerOptions,
  type PlannerPrefs,
  type PlannerTask,
} from '../src/schedule/engine';

const UTC = 'UTC';
const created0 = new Date('2026-01-01T00:00:00.000Z');

function task(id: string, over: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id,
    title: id,
    durationMinutes: 60,
    dueAt: null,
    priority: 'none' as TaskPriority,
    createdAt: created0,
    ...over,
  };
}

function prefs(over: Partial<PlannerPrefs> = {}): PlannerPrefs {
  return {
    workdayStartMinutes: 9 * 60,
    workdayEndMinutes: 17 * 60,
    workingDays: new Set([0, 1, 2, 3, 4, 5, 6]),
    minBlockMinutes: 30,
    ...over,
  };
}

const opts = (now: string, horizonDays = 1): PlannerOptions => ({
  now: new Date(now),
  horizonDays,
  tz: UTC,
});

const iso = (s: string) => new Date(s).getTime();
const busy = (start: string, end: string): BusyInterval => ({ start: iso(start), end: iso(end) });

describe('planSchedule (pure engine)', () => {
  it('orders by due date, then places into working hours on the min-block grid', () => {
    const tasks = [
      task('A', { dueAt: new Date('2026-07-13T12:00:00.000Z') }),
      task('B', { priority: 'high' }), // no due date → after dated ones
      task('C', { dueAt: new Date('2026-07-13T11:00:00.000Z') }),
    ];
    const { placements, unplaceable } = planSchedule(tasks, [], prefs(), opts('2026-07-13T08:00:00.000Z'));

    expect(unplaceable).toHaveLength(0);
    expect(placements.map((p) => p.taskId)).toEqual(['C', 'A', 'B']); // earliest due first
    expect(placements[0]?.start.toISOString()).toBe('2026-07-13T09:00:00.000Z');
    expect(placements[1]?.start.toISOString()).toBe('2026-07-13T10:00:00.000Z');
    expect(placements[2]?.start.toISOString()).toBe('2026-07-13T11:00:00.000Z');
  });

  it('avoids busy blocks and snaps the resumed start up to the grid', () => {
    const tasks = [task('A')];
    const { placements } = planSchedule(
      tasks,
      [busy('2026-07-13T09:00:00.000Z', '2026-07-13T10:15:00.000Z')],
      prefs(),
      opts('2026-07-13T08:00:00.000Z'),
    );
    // Free time resumes at 10:15 → snapped up to the next 30-min line = 10:30.
    expect(placements[0]?.start.toISOString()).toBe('2026-07-13T10:30:00.000Z');
    expect(placements[0]?.end.toISOString()).toBe('2026-07-13T11:30:00.000Z');
  });

  it('never places a block that would finish after its due date', () => {
    const tasks = [task('A', { durationMinutes: 120, dueAt: new Date('2026-07-13T10:00:00.000Z') })];
    const { placements, unplaceable } = planSchedule(tasks, [], prefs(), opts('2026-07-13T08:00:00.000Z'));
    expect(placements).toHaveLength(0);
    expect(unplaceable[0]?.reason).toBe('No free slot before its due date');
  });

  it('flags an already-passed due date', () => {
    const tasks = [task('A', { dueAt: new Date('2026-07-13T07:00:00.000Z') })];
    const { unplaceable } = planSchedule(tasks, [], prefs(), opts('2026-07-13T08:00:00.000Z'));
    expect(unplaceable[0]?.reason).toBe('Due date has already passed');
  });

  it('flags tasks with no duration', () => {
    const tasks = [task('A', { durationMinutes: null })];
    const { placements, unplaceable } = planSchedule(tasks, [], prefs(), opts('2026-07-13T08:00:00.000Z'));
    expect(placements).toHaveLength(0);
    expect(unplaceable[0]?.reason).toBe('No duration set — add an estimate');
  });

  it('never places in the past (clamps the first window to now)', () => {
    const now = '2026-07-13T10:00:00.000Z';
    const { placements } = planSchedule([task('A')], [], prefs(), opts(now));
    expect(placements[0]?.start.toISOString()).toBe('2026-07-13T10:00:00.000Z');
    expect(placements[0]!.start.getTime()).toBeGreaterThanOrEqual(iso(now));
  });

  it('skips non-working days', () => {
    const now = new Date('2026-07-13T08:00:00.000Z');
    const workingDays = new Set([0, 1, 2, 3, 4, 5, 6]);
    workingDays.delete(now.getUTCDay()); // exclude today
    const { placements, unplaceable } = planSchedule([task('A')], [], prefs({ workingDays }), {
      now,
      horizonDays: 1,
      tz: UTC,
    });
    expect(placements).toHaveLength(0);
    expect(unplaceable[0]?.reason).toBe('No free time in the next 1 days');
  });

  it('is deterministic — same inputs yield the same proposal hash', () => {
    const build = () => [
      task('A', { dueAt: new Date('2026-07-13T15:00:00.000Z') }),
      task('B'),
    ];
    const toDto = (p: { taskId: string; start: Date; end: Date }) => ({
      taskId: p.taskId,
      start: p.start.toISOString(),
      end: p.end.toISOString(),
    });
    const first = planSchedule(build(), [], prefs(), opts('2026-07-13T08:00:00.000Z'));
    const second = planSchedule(build(), [], prefs(), opts('2026-07-13T08:00:00.000Z'));
    expect(proposalHashOf(first.placements.map(toDto))).toBe(
      proposalHashOf(second.placements.map(toDto)),
    );
  });
});
