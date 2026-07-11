/**
 * Auto-scheduling engine (Wave 3) — a PURE, deterministic packer.
 *
 * No database, no clock of its own: given the caller's sizeable tasks, the busy
 * blocks to avoid, the working-hours preferences, and a fixed `now`, it returns
 * a proposed set of placements plus the tasks it could not place. The same
 * inputs always yield the same output (so `proposalHashOf` is stable and applies
 * are idempotent).
 *
 * ── Algorithm ──────────────────────────────────────────────────────────────
 * 1. Working windows: for each day in [now, now + horizonDays), if the day is a
 *    working day, the window is [workdayStart, workdayEnd] in the caller's local
 *    time. The first window is clamped so we never place in the past.
 * 2. Free intervals: subtract every busy block (existing timed tasks, iCal
 *    events, connected-calendar busy) from the working windows.
 * 3. Ordering (deterministic): tasks WITH a due date first, then tasks without.
 *    Within each group: earliest due first (overdue-risk), then priority
 *    desc (high→none), then created asc, then id asc as a final tie-break.
 * 4. Placement: for each task, walk free intervals chronologically; snap the
 *    start UP to the `minBlockMinutes` grid (relative to that day's local
 *    midnight). The block [start, start+duration] must fit inside the interval,
 *    and — if the task has a due date — must END on or before it. The first fit
 *    wins; the consumed time (interval start … block end) is removed so later
 *    tasks pack after it.
 *
 * ── Due-date preservation rule (documented per the Wave-3 spec) ──────────────
 * The engine never proposes to move a due date. `dueAt` on a placement is echoed
 * from the task (or null). The DB layer applies the rule: a task that already
 * has a due date keeps it (we only set start_at); a task with no due date gets
 * dueAt = start + duration. See scheduleRepo.apply.
 */
import { startOfDayUtc, timeZoneOffsetMs, type TaskPriority } from '@flowtick/shared';

const MINUTE_MS = 60_000;

/** A candidate task the engine may place. Duration is in minutes (null = unsized). */
export interface PlannerTask {
  id: string;
  title: string;
  durationMinutes: number | null;
  dueAt: Date | null;
  priority: TaskPriority;
  createdAt: Date;
}

/** A block of time the engine must avoid, as [start, end) epoch-ms. */
export interface BusyInterval {
  start: number;
  end: number;
}

export interface PlannerPrefs {
  /** Minutes since local midnight. */
  workdayStartMinutes: number;
  workdayEndMinutes: number;
  /** JS weekday numbers (0 = Sun … 6 = Sat) the scheduler may use. */
  workingDays: ReadonlySet<number>;
  minBlockMinutes: number;
}

export interface PlannerOptions {
  now: Date;
  horizonDays: number;
  /** IANA timezone the working hours are expressed in. */
  tz: string;
}

export interface EnginePlacement {
  taskId: string;
  title: string;
  start: Date;
  end: Date;
  dueAt: Date | null;
  hadDueDate: boolean;
  reason: string;
}

export interface EngineUnplaceable {
  taskId: string;
  title: string;
  reason: string;
}

export interface EngineResult {
  placements: EnginePlacement[];
  unplaceable: EngineUnplaceable[];
}

interface FreeInterval {
  start: number;
  end: number;
  /** tz offset (ms) for this interval's day — constant within a day. */
  offset: number;
}

const PRIORITY_RANK: Record<TaskPriority, number> = { none: 0, low: 1, med: 2, high: 3 };

/** Local weekday (0=Sun … 6=Sat) of the local-midnight instant `dayStartUtc`. */
function localWeekday(tz: string, dayStartUtc: Date): number {
  const offset = timeZoneOffsetMs(tz, dayStartUtc);
  return new Date(dayStartUtc.getTime() + offset).getUTCDay();
}

/** Build the working windows across the horizon, earliest first, clamped to `now`. */
function workingWindows(prefs: PlannerPrefs, opts: PlannerOptions): FreeInterval[] {
  const nowMs = opts.now.getTime();
  const windows: FreeInterval[] = [];
  for (let d = 0; d < opts.horizonDays; d += 1) {
    const dayStart = startOfDayUtc(opts.tz, opts.now, d);
    if (!prefs.workingDays.has(localWeekday(opts.tz, dayStart))) continue;
    const offset = timeZoneOffsetMs(opts.tz, dayStart);
    const start = dayStart.getTime() + prefs.workdayStartMinutes * MINUTE_MS;
    const end = dayStart.getTime() + prefs.workdayEndMinutes * MINUTE_MS;
    const clampedStart = Math.max(start, nowMs);
    if (clampedStart >= end) continue;
    windows.push({ start: clampedStart, end, offset });
  }
  return windows;
}

/** Subtract busy blocks from the working windows → chronological free intervals. */
function freeIntervals(windows: FreeInterval[], busy: BusyInterval[]): FreeInterval[] {
  const sorted = busy
    .filter((b) => b.end > b.start)
    .slice()
    .sort((a, b) => a.start - b.start);
  const out: FreeInterval[] = [];
  for (const w of windows) {
    let cursor = w.start;
    for (const b of sorted) {
      if (b.end <= cursor) continue;
      if (b.start >= w.end) break;
      if (b.start > cursor) out.push({ start: cursor, end: Math.min(b.start, w.end), offset: w.offset });
      cursor = Math.max(cursor, b.end);
      if (cursor >= w.end) break;
    }
    if (cursor < w.end) out.push({ start: cursor, end: w.end, offset: w.offset });
  }
  return out;
}

/** Round an instant UP to the next `blockMs` grid line, measured from local midnight. */
function snapUpToGrid(ms: number, offset: number, blockMs: number): number {
  const local = ms + offset;
  const aligned = Math.ceil(local / blockMs) * blockMs;
  return aligned - offset;
}

/** Deterministic candidate order (see the file header, step 3). */
function orderCandidates(tasks: readonly PlannerTask[]): PlannerTask[] {
  return tasks.slice().sort((a, b) => {
    const aDue = a.dueAt ? a.dueAt.getTime() : null;
    const bDue = b.dueAt ? b.dueAt.getTime() : null;
    if ((aDue === null) !== (bDue === null)) return aDue === null ? 1 : -1; // dated first
    if (aDue !== null && bDue !== null && aDue !== bDue) return aDue - bDue; // earliest due
    const pr = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]; // priority desc
    if (pr !== 0) return pr;
    const created = a.createdAt.getTime() - b.createdAt.getTime(); // oldest first
    if (created !== 0) return created;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function planSchedule(
  tasks: readonly PlannerTask[],
  busy: readonly BusyInterval[],
  prefs: PlannerPrefs,
  opts: PlannerOptions,
): EngineResult {
  const blockMs = prefs.minBlockMinutes * MINUTE_MS;
  const free = freeIntervals(workingWindows(prefs, opts), [...busy]);
  const nowMs = opts.now.getTime();

  const placements: EnginePlacement[] = [];
  const unplaceable: EngineUnplaceable[] = [];

  for (const task of orderCandidates(tasks)) {
    if (task.durationMinutes === null || task.durationMinutes <= 0) {
      unplaceable.push({ taskId: task.id, title: task.title, reason: 'No duration set — add an estimate' });
      continue;
    }
    const durationMs = task.durationMinutes * MINUTE_MS;
    const dueMs = task.dueAt ? task.dueAt.getTime() : null;

    let placed = false;
    for (const interval of free) {
      if (interval.end <= interval.start) continue;
      const start = snapUpToGrid(Math.max(interval.start, nowMs), interval.offset, blockMs);
      const end = start + durationMs;
      if (end > interval.end) continue;
      if (dueMs !== null && end > dueMs) continue; // must finish before the deadline

      placements.push({
        taskId: task.id,
        title: task.title,
        start: new Date(start),
        end: new Date(end),
        dueAt: task.dueAt,
        hadDueDate: task.dueAt !== null,
        reason: task.dueAt ? 'Placed before its due date' : 'Filled into open time',
      });
      interval.start = end; // consume up to the block end; later tasks pack after
      placed = true;
      break;
    }

    if (!placed) {
      let reason: string;
      if (dueMs !== null && dueMs <= nowMs) reason = 'Due date has already passed';
      else if (dueMs !== null) reason = 'No free slot before its due date';
      else reason = `No free time in the next ${opts.horizonDays} days`;
      unplaceable.push({ taskId: task.id, title: task.title, reason });
    }
  }

  return { placements, unplaceable };
}
