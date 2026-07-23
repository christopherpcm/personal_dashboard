/**
 * Auto-scheduling (Wave 3, opt-in): shared Zod schemas + wire types for the
 * Motion/Reclaim-style scheduler. The feature is OFF by default and gated by a
 * server-side enable flag stored in `users.prefs.autoSchedule`.
 *
 * Everything here is transport-shaped (ISO strings, plain objects) so it can be
 * imported by the API (validation) and mirrored by the frontend.
 */
import { z } from 'zod';

import { emailPrefsSchema } from './notify';

// ---------------------------------------------------------------------------
// Preferences (persisted server-side in users.prefs.autoSchedule)
// ---------------------------------------------------------------------------

export const AUTOSCHEDULE_MIN_BLOCKS = [15, 30, 60] as const;
export type AutoScheduleMinBlock = (typeof AUTOSCHEDULE_MIN_BLOCKS)[number];

/** Weekday numbers use the JS `Date#getDay` convention: 0 = Sunday … 6 = Saturday. */
export interface AutoSchedulePrefs {
  /** Master switch. OFF by default — when false, nothing appears in the UI. */
  enabled: boolean;
  /** Local start of the working day, "HH:MM" 24h. */
  workdayStart: string;
  /** Local end of the working day, "HH:MM" 24h. */
  workdayEnd: string;
  /** Days the scheduler may place work on (0 = Sun … 6 = Sat). */
  workingDays: number[];
  /** Grid granularity for placement starts, minutes. */
  minBlockMinutes: AutoScheduleMinBlock;
}

export const DEFAULT_AUTOSCHEDULE_PREFS: AutoSchedulePrefs = {
  enabled: false,
  workdayStart: '09:00',
  workdayEnd: '18:00',
  workingDays: [1, 2, 3, 4, 5],
  minBlockMinutes: 30,
};

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = z.string().regex(HHMM_RE, 'Expected HH:MM (24h)');

/** Minutes since local midnight for an "HH:MM" string. */
export function hhmmToMinutes(s: string): number {
  const [h, m] = s.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

export const autoSchedulePrefsSchema = z
  .object({
    enabled: z.boolean(),
    workdayStart: hhmm,
    workdayEnd: hhmm,
    workingDays: z.array(z.number().int().min(0).max(6)).max(7),
    minBlockMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  })
  .refine((v) => hhmmToMinutes(v.workdayStart) < hhmmToMinutes(v.workdayEnd), {
    message: 'workdayStart must be before workdayEnd',
  });

/**
 * Defensively normalize whatever sits under `users.prefs.autoSchedule` into a
 * complete, valid AutoSchedulePrefs (field-by-field, falling back to defaults).
 * Never throws — a garbage/legacy prefs blob degrades to defaults (feature OFF).
 */
export function normalizeAutoSchedulePrefs(prefs: unknown): AutoSchedulePrefs {
  const raw =
    prefs && typeof prefs === 'object' && 'autoSchedule' in prefs
      ? (prefs as { autoSchedule: unknown }).autoSchedule
      : undefined;
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_AUTOSCHEDULE_PREFS };

  const r = raw as Record<string, unknown>;
  const d = DEFAULT_AUTOSCHEDULE_PREFS;

  const enabled = typeof r.enabled === 'boolean' ? r.enabled : d.enabled;
  const workdayStart =
    typeof r.workdayStart === 'string' && HHMM_RE.test(r.workdayStart) ? r.workdayStart : d.workdayStart;
  const workdayEnd =
    typeof r.workdayEnd === 'string' && HHMM_RE.test(r.workdayEnd) ? r.workdayEnd : d.workdayEnd;
  const workingDays = Array.isArray(r.workingDays)
    ? [...new Set(r.workingDays.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 6))].sort(
        (a, b) => a - b,
      )
    : [...d.workingDays];
  const minBlockMinutes = (AUTOSCHEDULE_MIN_BLOCKS as readonly number[]).includes(Number(r.minBlockMinutes))
    ? (Number(r.minBlockMinutes) as AutoScheduleMinBlock)
    : d.minBlockMinutes;

  // Guard the invariant the strict schema enforces; otherwise keep the flag but
  // reset the (broken) window to the default one.
  if (hhmmToMinutes(workdayStart) >= hhmmToMinutes(workdayEnd)) {
    return { ...d, enabled, workingDays, minBlockMinutes };
  }
  return { enabled, workdayStart, workdayEnd, workingDays, minBlockMinutes };
}

// ---------------------------------------------------------------------------
// PATCH /v1/me/prefs — shallow top-level merge into users.prefs
// ---------------------------------------------------------------------------

export const updateMePrefsInput = z
  .object({
    autoSchedule: autoSchedulePrefsSchema.optional(),
    email: emailPrefsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty prefs patch' });
export type UpdateMePrefsInput = z.infer<typeof updateMePrefsInput>;

// ---------------------------------------------------------------------------
// POST /v1/schedule/auto
// ---------------------------------------------------------------------------

export const MAX_HORIZON_DAYS = 60;

export const scheduleAutoInput = z.object({
  horizonDays: z.number().int().min(1).max(MAX_HORIZON_DAYS).default(7),
  /** false = preview only; true = write placements (requires proposalHash echo). */
  apply: z.boolean().default(false),
  /** Echo of the previewed proposal's hash; stale applies are rejected (409). */
  proposalHash: z.string().min(1).max(64).optional(),
});
export type ScheduleAutoInput = z.infer<typeof scheduleAutoInput>;

/** One proposed (or applied) placement. Times are ISO datetimes. */
export interface SchedulePlacement {
  taskId: string;
  title: string;
  start: string;
  end: string;
  /** Whether the task already carried a due date (kept) vs. one we assigned. */
  hadDueDate: boolean;
  reason: string;
}

/** A candidate the scheduler could not place, with the human reason why. */
export interface ScheduleUnplaceable {
  taskId: string;
  title: string;
  reason: string;
}

export interface ScheduleProposalResult {
  /** true = these placements were written; false = preview. */
  applied: boolean;
  horizonDays: number;
  /** ISO timestamp the proposal was computed at (server clock). */
  generatedAt: string;
  /** Stable hash of the placement set; echo back on apply to avoid stale writes. */
  proposalHash: string;
  placements: SchedulePlacement[];
  unplaceable: ScheduleUnplaceable[];
}

export interface ScheduleClearResult {
  cleared: number;
}

// ---------------------------------------------------------------------------
// Deterministic proposal hash (shared by compute + apply)
// ---------------------------------------------------------------------------

/**
 * Order-independent hash over (taskId, start, end). Computing the same proposal
 * twice yields the same hash; any change (task added/removed, time moved) flips
 * it, so an apply carrying a stale hash is rejected.
 */
export function proposalHashOf(
  placements: readonly Pick<SchedulePlacement, 'taskId' | 'start' | 'end'>[],
): string {
  const canonical = placements
    .map((p) => `${p.taskId}|${p.start}|${p.end}`)
    .sort()
    .join(';');
  // djb2 (xor variant), rendered unsigned base36.
  let hash = 5381;
  for (let i = 0; i < canonical.length; i += 1) {
    hash = (hash * 33) ^ canonical.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}
