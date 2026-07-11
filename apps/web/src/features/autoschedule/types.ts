/**
 * Frontend mirror of the auto-scheduling wire types (@flowtick/shared). The web
 * app is intentionally decoupled from the shared package, so these are kept in
 * sync by hand — same shapes, no zod.
 */

export type AutoScheduleMinBlock = 15 | 30 | 60;
export const AUTOSCHEDULE_MIN_BLOCKS: AutoScheduleMinBlock[] = [15, 30, 60];

/** Weekday numbers: 0 = Sun … 6 = Sat (JS Date#getDay). */
export interface AutoSchedulePrefs {
  enabled: boolean;
  workdayStart: string; // "HH:MM"
  workdayEnd: string; // "HH:MM"
  workingDays: number[];
  minBlockMinutes: AutoScheduleMinBlock;
}

export const DEFAULT_AUTOSCHEDULE_PREFS: AutoSchedulePrefs = {
  enabled: false,
  workdayStart: '09:00',
  workdayEnd: '18:00',
  workingDays: [1, 2, 3, 4, 5],
  minBlockMinutes: 30,
};

export interface SchedulePlacement {
  taskId: string;
  title: string;
  start: string; // ISO
  end: string; // ISO
  hadDueDate: boolean;
  reason: string;
}

export interface ScheduleUnplaceable {
  taskId: string;
  title: string;
  reason: string;
}

export interface ScheduleProposalResult {
  applied: boolean;
  horizonDays: number;
  generatedAt: string;
  proposalHash: string;
  placements: SchedulePlacement[];
  unplaceable: ScheduleUnplaceable[];
}

/** Weekday labels indexed by JS weekday (0 = Sun). */
export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
