/**
 * Focus/Pomodoro domain (plan.md §6.7): wire schemas for focus records and
 * the stats endpoint. Records are owner-private (user_id = caller).
 */
import { z } from 'zod';

export const FOCUS_BUCKETS = ['day', 'week', 'month'] as const;
export type FocusBucket = (typeof FOCUS_BUCKETS)[number];

const isoDateTime = z.iso.datetime({ offset: true });

/** POST /v1/focus — one finished (or abandoned) focus session. */
export const createFocusInput = z
  .object({
    type: z.enum(['pomo', 'stopwatch']),
    startedAt: isoDateTime,
    durationSec: z
      .number()
      .int()
      .min(1)
      .max(24 * 60 * 60),
    completed: z.boolean().default(false),
    taskId: z.uuid().optional(),
    habitId: z.uuid().optional(),
  })
  .refine((v) => !(v.taskId && v.habitId), {
    message: 'Link a focus record to a task or a habit, not both',
  });
export type CreateFocusInput = z.infer<typeof createFocusInput>;

/** Query params for GET /v1/focus (list, newest first). */
export const focusListQuery = z.object({
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type FocusListQuery = z.infer<typeof focusListQuery>;

/**
 * Query params for GET /v1/focus/stats. `tzOffsetMinutes` shifts timestamps
 * before bucketing so "day" buckets match the CLIENT's local midnight
 * (e.g. IST passes +330). Defaults: trailing 30 days, day buckets, UTC.
 */
export const focusStatsQuery = z.object({
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  bucket: z.enum(FOCUS_BUCKETS).default('day'),
  tzOffsetMinutes: z.coerce.number().int().min(-14 * 60).max(14 * 60).default(0),
});
export type FocusStatsQuery = z.infer<typeof focusStatsQuery>;

export interface FocusTrendPoint {
  /** Local (offset-shifted) bucket start date, YYYY-MM-DD. */
  bucketStart: string;
  totalSec: number;
  sessions: number;
}

/** Response of GET /v1/focus/stats. */
export interface FocusStats {
  from: string;
  to: string;
  bucket: FocusBucket;
  totalSec: number;
  sessions: number;
  avgSessionSec: number;
  pomoCount: number;
  pomoCompletedCount: number;
  /** completed pomos ÷ total pomos; 0 when there are no pomos. */
  pomoCompletionRate: number;
  trend: FocusTrendPoint[];
}

export interface FocusRecordWire {
  id: string;
  workspaceId: string;
  userId: string;
  taskId: string | null;
  habitId: string | null;
  type: 'pomo' | 'stopwatch';
  startedAt: string;
  durationSec: number;
  completed: boolean;
}
