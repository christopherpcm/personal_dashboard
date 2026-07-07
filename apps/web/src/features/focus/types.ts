/**
 * Focus feature wire types — mirror packages/shared focus schemas (the web app
 * intentionally has no dependency on @flowtick/shared in this wave).
 */

export type FocusType = 'pomo' | 'stopwatch';
export type FocusBucket = 'day' | 'week' | 'month';

/** POST /v1/focus body — one finished or abandoned focus session. */
export interface CreateFocusInput {
  type: FocusType;
  /** ISO datetime with offset. */
  startedAt: string;
  durationSec: number;
  completed: boolean;
  taskId?: string;
  habitId?: string;
}

export interface FocusRecord {
  id: string;
  workspaceId: string;
  userId: string;
  taskId: string | null;
  habitId: string | null;
  type: FocusType;
  startedAt: string;
  durationSec: number;
  completed: boolean;
}

export interface FocusTrendPoint {
  /** Local (offset-shifted) bucket start date, YYYY-MM-DD. */
  bucketStart: string;
  totalSec: number;
  sessions: number;
}

export interface FocusStats {
  from: string;
  to: string;
  bucket: FocusBucket;
  totalSec: number;
  sessions: number;
  avgSessionSec: number;
  pomoCount: number;
  pomoCompletedCount: number;
  pomoCompletionRate: number;
  trend: FocusTrendPoint[];
}

/** A minimal reference the focus session can be linked to. */
export interface LinkTarget {
  kind: 'task' | 'habit';
  id: string;
  label: string;
  icon?: string | null;
}
