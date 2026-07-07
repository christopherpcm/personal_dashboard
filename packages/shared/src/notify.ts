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
export const NOTIFICATION_TYPES = ['mention', 'task.assigned', 'reminder', 'digest'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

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
  channel: 'inapp' | 'push';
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
  icalUrl: z.url(),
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

const importSubtaskSchema = z.object({
  title: z.string().min(1).max(2000),
  isDone: z.boolean().optional(),
  sortOrder: z.number().optional(),
});
const importChecklistSchema = z.object({
  text: z.string().min(1).max(2000),
  isDone: z.boolean().optional(),
  sortOrder: z.number().optional(),
});

export const importTaskSchema = z.object({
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
  subtasks: z.array(importSubtaskSchema).optional(),
  checklist: z.array(importChecklistSchema).optional(),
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
