/**
 * Zod input schemas + view parsing for the task domain (plan.md §6.1/6.2/§11).
 * Shared by the API (validation) and available to the frontend.
 */
import { z } from 'zod';
import { repeatFromSchema, taskPrioritySchema, taskStatusSchema } from '../schemas';
import { filterRulesSchema } from './filterRules';
import { isValidRrule } from './recurrence';

const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();

const rruleText = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(isValidRrule, 'Invalid RRULE string');

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export const createTaskInput = z
  .object({
    title: z.string().trim().min(1).max(500),
    /** Home: personal list XOR project. Neither -> the caller's Inbox. */
    listId: z.uuid().optional(),
    projectId: z.uuid().optional(),
    /** Promote this task to a subtask of another task in the same home (single-level). */
    parentTaskId: z.uuid().optional(),
    descriptionMd: z.string().max(20_000).optional(),
    priority: taskPrioritySchema.optional(),
    dueAt: isoDateTime.optional(),
    startAt: isoDateTime.optional(),
    isAllDay: z.boolean().optional(),
    tz: z.string().max(64).optional(),
    isFloating: z.boolean().optional(),
    recurrenceRrule: rruleText.optional(),
    repeatFrom: repeatFromSchema.optional(),
    tagIds: z.array(z.uuid()).max(50).optional(),
    /** Wave 3: expected duration for auto-scheduling (minutes 1–1440). */
    durationMinutes: z.number().int().min(1).max(1440).optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => !(v.listId && v.projectId), {
    message: 'A task lives in exactly one home: listId XOR projectId',
  });
export type CreateTaskInput = z.infer<typeof createTaskInput>;

export const updateTaskInput = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    descriptionMd: z.string().max(20_000).nullable().optional(),
    status: taskStatusSchema.optional(),
    priority: taskPrioritySchema.optional(),
    dueAt: isoDateTime.nullable().optional(),
    startAt: isoDateTime.nullable().optional(),
    isAllDay: z.boolean().optional(),
    tz: z.string().max(64).nullable().optional(),
    isFloating: z.boolean().optional(),
    recurrenceRrule: rruleText.nullable().optional(),
    repeatFrom: repeatFromSchema.optional(),
    /** Move to another personal list owned by the caller. */
    listId: z.uuid().optional(),
    /** Re-parent (null detaches to top-level). Parent must share this task's home. */
    parentTaskId: z.uuid().nullable().optional(),
    /** Replace the full tag set (owner-scoped tags only). */
    tagIds: z.array(z.uuid()).max(50).optional(),
    /** Wave 3: expected duration for auto-scheduling (minutes 1–1440; null = unsized). */
    durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateTaskInput = z.infer<typeof updateTaskInput>;

/** POST /v1/tasks/batch — bulk edit / postpone / move (plan.md §11). */
export const batchTaskInput = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('postpone'),
    ids: z.array(z.uuid()).min(1).max(200),
    /** Local calendar date to land on; each task keeps its time-of-day. */
    toDate: isoDate,
  }),
  z.object({
    op: z.literal('edit'),
    ids: z.array(z.uuid()).min(1).max(200),
    patch: z
      .object({
        priority: taskPrioritySchema.optional(),
        status: taskStatusSchema.optional(),
        dueAt: isoDateTime.nullable().optional(),
      })
      .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' }),
  }),
  z.object({
    op: z.literal('move'),
    ids: z.array(z.uuid()).min(1).max(200),
    listId: z.uuid(),
  }),
]);
export type BatchTaskInput = z.infer<typeof batchTaskInput>;

/**
 * Reorder within a container (midpoint insertion, plan.md §4).
 * `afterId` = sibling that ends up directly ABOVE the moved row,
 * `beforeId` = sibling directly BELOW. At least one is required.
 */
export const reorderInput = z
  .object({
    afterId: z.uuid().optional(),
    beforeId: z.uuid().optional(),
  })
  .refine((v) => v.afterId !== undefined || v.beforeId !== undefined, {
    message: 'Provide afterId and/or beforeId',
  });
export type ReorderInput = z.infer<typeof reorderInput>;

export const occurrenceDateParam = isoDate;

// ---------------------------------------------------------------------------
// Subtasks & checklist items
// ---------------------------------------------------------------------------

export const createSubtaskInput = z.object({
  title: z.string().trim().min(1).max(500),
  parentSubtaskId: z.uuid().optional(),
});
export type CreateSubtaskInput = z.infer<typeof createSubtaskInput>;

export const updateSubtaskInput = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    isDone: z.boolean().optional(),
    parentSubtaskId: z.uuid().nullable().optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateSubtaskInput = z.infer<typeof updateSubtaskInput>;

export const createChecklistItemInput = z.object({
  text: z.string().trim().min(1).max(500),
});
export type CreateChecklistItemInput = z.infer<typeof createChecklistItemInput>;

export const updateChecklistItemInput = z
  .object({
    text: z.string().trim().min(1).max(500).optional(),
    isDone: z.boolean().optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateChecklistItemInput = z.infer<typeof updateChecklistItemInput>;

// ---------------------------------------------------------------------------
// Lists / folders / tags / filters (owner-scoped CRUD)
// ---------------------------------------------------------------------------

export const updateListInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    color: z.string().max(32).nullable().optional(),
    emoji: z.string().max(16).nullable().optional(),
    folderId: z.uuid().nullable().optional(),
    viewMode: z.string().max(32).optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateListInput = z.infer<typeof updateListInput>;

export const createFolderInput = z.object({
  name: z.string().trim().min(1).max(120),
});
export type CreateFolderInput = z.infer<typeof createFolderInput>;

export const updateFolderInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateFolderInput = z.infer<typeof updateFolderInput>;

export const createTagInput = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().max(32).optional(),
  parentTagId: z.uuid().optional(),
});
export type CreateTagInput = z.infer<typeof createTagInput>;

export const updateTagInput = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    color: z.string().max(32).nullable().optional(),
    parentTagId: z.uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateTagInput = z.infer<typeof updateTagInput>;

export const createFilterInput = z.object({
  name: z.string().trim().min(1).max(120),
  rules: filterRulesSchema,
});
export type CreateFilterInput = z.infer<typeof createFilterInput>;

export const updateFilterInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    rules: filterRulesSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateFilterInput = z.infer<typeof updateFilterInput>;

// ---------------------------------------------------------------------------
// View parsing — GET /v1/tasks?view=…
// ---------------------------------------------------------------------------

export type ParsedTaskView =
  | { kind: 'today' }
  | { kind: 'next7' }
  | { kind: 'inbox' }
  | { kind: 'completed' }
  | { kind: 'wontdo' }
  | { kind: 'trash' }
  | { kind: 'all' }
  | { kind: 'range' }
  | { kind: 'assigneeMe' }
  | { kind: 'mywork' }
  | { kind: 'list'; id: string }
  | { kind: 'tag'; id: string }
  | { kind: 'filter'; id: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Query for the calendar/timeline date-range view (plan.md §6.3/6.4). Both
 * bounds are ISO datetimes; the window is clamped to a sane maximum span.
 */
export const MAX_RANGE_DAYS = 92;
export const rangeViewInput = z
  .object({ from: isoDateTime, to: isoDateTime })
  .refine((v) => new Date(v.to).getTime() >= new Date(v.from).getTime(), {
    message: 'to must be on or after from',
  })
  .refine(
    (v) => new Date(v.to).getTime() - new Date(v.from).getTime() <= MAX_RANGE_DAYS * 864e5,
    { message: `Range must not exceed ${MAX_RANGE_DAYS} days` },
  );
export type RangeViewInput = z.infer<typeof rangeViewInput>;

/** Parse the `?view=` query value. Returns null for malformed input. */
export function parseTaskView(raw: string | undefined): ParsedTaskView | null {
  const value = raw ?? 'all';
  switch (value) {
    case 'today':
    case 'next7':
    case 'inbox':
    case 'completed':
    case 'wontdo':
    case 'trash':
    case 'all':
    case 'range':
    case 'mywork':
      return { kind: value };
    case 'assignee:me':
      return { kind: 'assigneeMe' };
    default: {
      const [prefix, id] = value.split(':', 2);
      if ((prefix === 'list' || prefix === 'tag' || prefix === 'filter') && id && UUID_RE.test(id)) {
        return { kind: prefix, id };
      }
      return null;
    }
  }
}
