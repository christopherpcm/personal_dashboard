/**
 * Habit feature wire types — mirror packages/shared habit schemas (the web
 * app intentionally has no dependency on @flowtick/shared in this wave).
 */

export type HabitFrequency =
  | { type: 'daily' }
  | { type: 'timesPerWeek'; times: number }
  | { type: 'weekdays'; weekdays: number[] };

export interface Habit {
  id: string;
  name: string;
  frequency: HabitFrequency;
  quantityGoal: number | null;
  icon: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface HabitLog {
  id: string;
  habitId: string;
  logDate: string; // YYYY-MM-DD
  value: number | null;
  note: string | null;
}

export interface HabitStats {
  habitId: string;
  today: string;
  currentStreak: number;
  bestStreak: number;
  streakUnit: 'days' | 'weeks';
  monthlyRate: number; // 0..1
  totalCheckins: number;
  heatmap: Record<string, number>;
}

export interface HabitInput {
  name: string;
  frequency: HabitFrequency;
  quantityGoal?: number | null;
  icon?: string | null;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function frequencyLabel(f: HabitFrequency): string {
  switch (f.type) {
    case 'daily':
      return 'Every day';
    case 'timesPerWeek':
      return `${f.times}× per week`;
    case 'weekdays':
      return [...f.weekdays]
        .sort((a, b) => a - b)
        .map((d) => WEEKDAY_SHORT[d])
        .join(', ');
  }
}

/** Does a log value count as completed? (mirror of shared dayCounts). */
export function logCounts(value: number | null | undefined, goal: number | null): boolean {
  if (value === null || value === undefined || value <= 0) return false;
  if (goal === null || goal <= 0) return true;
  return value >= goal;
}
