/**
 * Phase 7 shared contracts (plan.md §6.5/§6.8/§6.9/§11):
 * notifications, reminders, Web Push, search, iCal subscriptions, export/import.
 *
 * Kept in its own file so the Phase 7 (notify) wave never conflicts with the
 * sibling views/KPI waves editing packages/shared/src/index.ts.
 */
import { z } from 'zod';
import { taskPrioritySchema, taskStatusSchema } from './schemas';

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/** Notification `type` values written across the app (bell fan-in). */
export const NOTIFICATION_TYPES = [
  'mention',
  'task.assigned',
  'reminder',
  'digest',
  'project.added',
  'invite',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

// ---------------------------------------------------------------------------
// Email notification preferences (persisted server-side in users.prefs.email)
// ---------------------------------------------------------------------------

/**
 * Per-user email delivery toggles. `enabled` is the master switch; the rest are
 * per-event opt-outs. All default true (email on for everything once configured).
 */
export interface EmailPrefs {
  /** Master switch for all (non-transactional) email delivery. */
  enabled: boolean;
  reminders: boolean;
  digest: boolean;
  assignments: boolean;
  mentions: boolean;
  projectAdds: boolean;
}

export const DEFAULT_EMAIL_PREFS: EmailPrefs = {
  enabled: true,
  reminders: true,
  digest: true,
  assignments: true,
  mentions: true,
  projectAdds: true,
};

/**
 * Wire schema for a full EmailPrefs blob (the shape sent by the Settings UI on
 * PATCH /v1/me/prefs under the `email` key). All fields required — the client
 * always sends the complete, normalized object so the shallow top-level merge in
 * `mergeUserPrefs` replaces `email` wholesale without dropping toggles.
 */
export const emailPrefsSchema = z.object({
  enabled: z.boolean(),
  reminders: z.boolean(),
  digest: z.boolean(),
  assignments: z.boolean(),
  mentions: z.boolean(),
  projectAdds: z.boolean(),
});

/**
 * Defensively normalize whatever sits under `users.prefs.email` into a complete,
 * valid EmailPrefs. Tolerant of shape: accepts either the whole prefs object
 * (`{ email: {...} }`) or the email sub-object directly. Only boolean fields are
 * coerced; anything else (junk/legacy) falls back to the default. Never throws.
 */
export function normalizeEmailPrefs(raw: unknown): EmailPrefs {
  const source =
    raw && typeof raw === 'object' && 'email' in raw
      ? (raw as { email: unknown }).email
      : raw;
  if (!source || typeof source !== 'object') return { ...DEFAULT_EMAIL_PREFS };

  const r = source as Record<string, unknown>;
  const d = DEFAULT_EMAIL_PREFS;
  const pick = (key: keyof EmailPrefs): boolean =>
    typeof r[key] === 'boolean' ? (r[key] as boolean) : d[key];

  return {
    enabled: pick('enabled'),
    reminders: pick('reminders'),
    digest: pick('digest'),
    assignments: pick('assignments'),
    mentions: pick('mentions'),
    projectAdds: pick('projectAdds'),
  };
}

/** Wire shape returned by GET /v1/notifications (enriched with actor info). */
export interface NotificationDto {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
  /** Resolved from payload.byUserId when present (actor display name/email). */
  actor: { id: string; displayName: string | null; email: string } | null;
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

/** Default "Plan your day" digest hour (local, workspace-tz-naive v1). */
export const DEFAULT_DIGEST_HOUR = 8;

/** Quick presets surfaced in the reminder picker (plan.md §6.5). */
export const REMINDER_PRESETS = [
  { label: 'At time of task', minutesBefore: 0 },
  { label: '5 minutes before', minutesBefore: 5 },
  { label: '30 minutes before', minutesBefore: 30 },
  { label: '1 hour before', minutesBefore: 60 },
  { label: '1 day before', minutesBefore: 1440 },
] as const;

/** At most 30 days before, keeps offsets sane. */
const MAX_OFFSET_MINUTES = 60 * 24 * 30;

/**
 * Create a reminder: EITHER an absolute `remindAt` OR a relative
 * `minutesBefore` (resolved against the task's due date server-side).
 */
export const createReminderInput = z
  .object({
    remindAt: isoDateTime.optional(),
    minutesBefore: z.number().int().min(0).max(MAX_OFFSET_MINUTES).optional(),
    channel: z.enum(['inapp', 'push']).default('inapp'),
  })
  .refine((d) => d.remindAt !== undefined || d.minutesBefore !== undefined, {
    message: 'Provide either remindAt or minutesBefore',
  });
export type CreateReminderInput = z.infer<typeof createReminderInput>;

export interface ReminderDto {
  id: string;
  taskId: string;
  remindAt: string;
  // Mirrors the DB `reminderChannelEnum` (email added with the email-notifications feature).
  channel: 'inapp' | 'push' | 'email';
  offsetMinutes: number | null;
  dispatchedAt: string | null;
}

// ---------------------------------------------------------------------------
// Web Push
// ---------------------------------------------------------------------------

export const pushKeysSchema = z.object({
  p256dh: z.string().min(1).max(512),
  auth: z.string().min(1).max(512),
});

export const pushSubscribeInput = z.object({
  endpoint: z.url(),
  keys: pushKeysSchema,
  userAgent: z.string().max(1024).optional(),
});
export type PushSubscribeInput = z.infer<typeof pushSubscribeInput>;

export const pushUnsubscribeInput = z.object({ endpoint: z.url() });
export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeInput>;

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export const searchQueryInput = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type SearchQueryInput = z.infer<typeof searchQueryInput>;

export interface SearchTaskHit {
  id: string;
  title: string;
  snippet: string | null;
  listId: string | null;
  projectId: string | null;
  status: string;
}
export interface SearchCommentHit {
  id: string;
  taskId: string;
  taskTitle: string;
  snippet: string;
}
export interface SearchResults {
  tasks: SearchTaskHit[];
  comments: SearchCommentHit[];
}

// ---------------------------------------------------------------------------
// iCal calendar subscriptions
// ---------------------------------------------------------------------------

export const createCalendarSubscriptionInput = z.object({
  // SECURITY (audit H-3): z.url() only checks parseability — it accepts file:,
  // gopher:, and anything else `new URL()` swallows. The server FETCHES this
  // value, so the scheme is pinned here and the destination address is
  // validated at connect time by apps/api/src/notify/safeFetch.ts.
  icalUrl: z
    .url()
    .max(2048)
    .refine(
      (raw) => {
        try {
          const p = new URL(raw).protocol;
          return p === 'http:' || p === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'icalUrl must be an http(s) URL' },
    ),
});
export type CreateCalendarSubscriptionInput = z.infer<typeof createCalendarSubscriptionInput>;

/** One cached VEVENT (subset), stored in calendar_subscriptions.cached_events. */
export interface CachedCalendarEvent {
  uid: string;
  summary: string;
  start: string;
  end: string | null;
  allDay: boolean;
}

// ---------------------------------------------------------------------------
// Export / import
// ---------------------------------------------------------------------------

export const EXPORT_VERSION = 1;
export const EXPORT_FORMATS = ['json', 'csv'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const exportQueryInput = z.object({
  format: z.enum(EXPORT_FORMATS).default('json'),
});

export const importTaskSchema = z.object({
  /** Original task id — used only to re-link parent/child on import (never reused as the new id). */
  id: z.uuid().optional(),
  title: z.string().min(1).max(2000),
  descriptionMd: z.string().nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  dueAt: z.string().nullable().optional(),
  startAt: z.string().nullable().optional(),
  isAllDay: z.boolean().optional(),
  isFloating: z.boolean().optional(),
  /** Name of the personal list this task belongs to (remapped on import). */
  listName: z.string().optional(),
  tags: z.array(z.string()).optional(),
  /** Original parentTaskId — subtasks are ordinary tasks; re-linked via the id map on import. */
  parentTaskId: z.uuid().nullable().optional(),
  sortOrder: z.number().optional(),
});
export type ImportTask = z.infer<typeof importTaskSchema>;

export const importListSchema = z.object({
  name: z.string().min(1).max(200),
  color: z.string().nullable().optional(),
  emoji: z.string().nullable().optional(),
  isInbox: z.boolean().optional(),
});

export const importTagSchema = z.object({
  name: z.string().min(1).max(200),
  color: z.string().nullable().optional(),
});

export const importHabitSchema = z.object({
  name: z.string().min(1).max(200),
  frequency: z.unknown().optional(),
  quantityGoal: z.number().nullable().optional(),
  icon: z.string().nullable().optional(),
});

export const importDataSchema = z.object({
  version: z.number().optional(),
  lists: z.array(importListSchema).optional(),
  tags: z.array(importTagSchema).optional(),
  tasks: z.array(importTaskSchema).optional(),
  habits: z.array(importHabitSchema).optional(),
});
export type ImportData = z.infer<typeof importDataSchema>;

export interface ExportData {
  version: number;
  exportedAt: string;
  lists: Array<z.infer<typeof importListSchema>>;
  tags: Array<z.infer<typeof importTagSchema>>;
  tasks: ImportTask[];
  habits: Array<z.infer<typeof importHabitSchema>>;
}
