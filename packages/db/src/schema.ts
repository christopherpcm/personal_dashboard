/**
 * Drizzle schema for every table in plan.md §4.
 *
 * Conventions:
 * - ids are uuid v4 (gen_random_uuid() default; app code may pre-generate with uuid v4)
 *   EXCEPT users.id which is the Cognito `sub` (text).
 * - every tenant-scoped table carries a non-null, indexed workspace_id FK.
 * - personal entities additionally carry owner_user_id (visible ONLY to owner).
 * - ordering columns are named sort_order (never `order`).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const workspaceRoleEnum = pgEnum('workspace_role', [
  'member',
  'project_admin',
  'global_admin',
]);
export const taskStatusEnum = pgEnum('task_status', [
  'open',
  'in_progress',
  'review',
  'done',
  'wontdo',
]);
export const taskPriorityEnum = pgEnum('task_priority', ['none', 'low', 'med', 'high']);
export const repeatFromEnum = pgEnum('repeat_from', ['due', 'completion']);
export const occurrenceStatusEnum = pgEnum('occurrence_status', ['completed', 'skipped']);
export const reminderChannelEnum = pgEnum('reminder_channel', ['inapp', 'push', 'email']);
export const sprintStatusEnum = pgEnum('sprint_status', ['planned', 'active', 'completed']);
export const focusTypeEnum = pgEnum('focus_type', ['pomo', 'stopwatch']);
export const projectStatusEnum = pgEnum('project_status', ['active', 'archived']);
export const calendarProviderEnum = pgEnum('calendar_provider', ['google', 'microsoft']);

const bytea = customType<{ data: Buffer; notNull: false; default: false }>({
  dataType() {
    return 'bytea';
  },
});

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

// ---------------------------------------------------------------------------
// Identity & tenancy
// ---------------------------------------------------------------------------

/** users.id = Cognito `sub` — provisioned/updated on first login from ID-token claims. */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  timezone: text('timezone'),
  prefs: jsonb('prefs').notNull().default({}),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  settings: jsonb('settings').notNull().default({}),
  createdBy: text('created_by').references(() => users.id),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

/** The isolation + role source of truth. PK (workspace_id, user_id). */
export const memberships = pgTable(
  'memberships',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: workspaceRoleEnum('role').notNull().default('member'),
    joinedAt: timestamptz('joined_at').notNull().defaultNow(),
    /**
     * Soft-delete tombstone (red-team RT-2). Membership is removed by SETTING
     * this rather than deleting the row, because AUTO_PROVISION_WORKSPACE_ID
     * re-runs on every authenticated request: a hard delete would be undone by
     * the removed user's very next call. The surviving row is what tells
     * autoProvisionMembership "this person was deliberately evicted — do not
     * resurrect them".
     */
    removedAt: timestamptz('removed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('memberships_user_idx').on(t.userId),
  ],
);

/** Email invites matched at login against the verified email claim (plan.md §0). */
export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: workspaceRoleEnum('role').notNull().default('member'),
    invitedBy: text('invited_by').references(() => users.id),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    acceptedAt: timestamptz('accepted_at'),
  },
  (t) => [
    // one OPEN invite per (workspace, email)
    uniqueIndex('invites_open_unique')
      .on(t.workspaceId, t.email)
      .where(sql`accepted_at IS NULL`),
    index('invites_ws_email_idx').on(t.workspaceId, t.email),
    index('invites_email_open_idx').on(t.email).where(sql`accepted_at IS NULL`),
  ],
);

// ---------------------------------------------------------------------------
// Personal organization (owner-scoped)
// ---------------------------------------------------------------------------

export const folders = pgTable(
  'folders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [index('folders_ws_owner_idx').on(t.workspaceId, t.ownerUserId)],
);

export const lists = pgTable(
  'lists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    folderId: uuid('folder_id').references(() => folders.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    color: text('color'),
    emoji: text('emoji'),
    background: jsonb('background'),
    viewMode: text('view_mode').notNull().default('list'),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    isInbox: boolean('is_inbox').notNull().default(false),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    index('lists_ws_owner_idx').on(t.workspaceId, t.ownerUserId),
    // exactly one Inbox per user per workspace
    uniqueIndex('lists_inbox_unique')
      .on(t.workspaceId, t.ownerUserId)
      .where(sql`is_inbox = true AND deleted_at IS NULL`),
  ],
);

export const tags = pgTable(
  'tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color'),
    parentTagId: uuid('parent_tag_id').references((): AnyPgColumn => tags.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('tags_ws_owner_idx').on(t.workspaceId, t.ownerUserId)],
);

// ---------------------------------------------------------------------------
// Projects & sprints (team entities)
// ---------------------------------------------------------------------------

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    key: text('key').notNull(),
    description: text('description'),
    leadUserId: text('lead_user_id').references(() => users.id),
    status: projectStatusEnum('status').notNull().default('active'),
    color: text('color'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    index('projects_ws_idx').on(t.workspaceId),
    uniqueIndex('projects_ws_key_unique').on(t.workspaceId, t.key),
  ],
);

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index('project_members_ws_user_idx').on(t.workspaceId, t.userId),
  ],
);

export const sprints = pgTable(
  'sprints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    goal: text('goal'),
    startDate: date('start_date'),
    endDate: date('end_date'),
    status: sprintStatusEnum('status').notNull().default('planned'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('sprints_ws_project_idx').on(t.workspaceId, t.projectId)],
);

/**
 * Shared, project-scoped labels (epic-style). One label per task (nullable
 * `tasks.projectLabelId`). NOT related to personal `tags`, which stay
 * owner-scoped and absent from project UI.
 */
export const projectLabels = pgTable(
  'project_labels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color'),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('project_labels_project_name_unique').on(t.projectId, t.name),
    index('project_labels_project_idx').on(t.projectId),
  ],
);

// ---------------------------------------------------------------------------
// Tasks & satellites
// ---------------------------------------------------------------------------

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** A task lives in exactly one home: personal list XOR project (check below). */
    listId: uuid('list_id').references(() => lists.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    sprintId: uuid('sprint_id').references(() => sprints.id, { onDelete: 'set null' }),
    /** Shared project label (epic-style). Deleting a label unlabels, never deletes. */
    projectLabelId: uuid('project_label_id').references((): AnyPgColumn => projectLabels.id, {
      onDelete: 'set null',
    }),
    parentTaskId: uuid('parent_task_id').references((): AnyPgColumn => tasks.id, {
      onDelete: 'cascade',
    }),
    title: text('title').notNull(),
    descriptionMd: text('description_md'),
    status: taskStatusEnum('status').notNull().default('open'),
    priority: taskPriorityEnum('priority').notNull().default('none'),
    dueAt: timestamptz('due_at'),
    startAt: timestamptz('start_at'),
    isAllDay: boolean('is_all_day').notNull().default(false),
    tz: text('tz'),
    isFloating: boolean('is_floating').notNull().default(false),
    recurrenceRrule: text('recurrence_rrule'),
    repeatFrom: repeatFromEnum('repeat_from').notNull().default('due'),
    assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    estimatePoints: doublePrecision('estimate_points'),
    estimatedPomo: integer('estimated_pomo'),
    /** Wave 3: expected duration for auto-scheduling (minutes; null = unsized). */
    durationMinutes: integer('duration_minutes'),
    /** Wave 3: placement was made by the auto-scheduler (it may re-place these). */
    autoScheduled: boolean('auto_scheduled').notNull().default(false),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    completedAt: timestamptz('completed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    check('tasks_home_xor', sql`(list_id IS NOT NULL) <> (project_id IS NOT NULL)`),
    index('tasks_ws_list_due_idx').on(t.workspaceId, t.listId, t.dueAt),
    index('tasks_ws_assignee_status_idx').on(t.workspaceId, t.assigneeId, t.status),
    index('tasks_ws_project_sprint_status_idx').on(
      t.workspaceId,
      t.projectId,
      t.sprintId,
      t.status,
    ),
    index('tasks_ws_due_idx').on(t.workspaceId, t.dueAt),
    index('tasks_parent_idx').on(t.parentTaskId),
    index('tasks_project_label_idx').on(t.projectLabelId),
  ],
);

export const taskTags = pgTable(
  'task_tags',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.tagId] }),
    index('task_tags_ws_idx').on(t.workspaceId),
  ],
);

/**
 * Full multi-assignee set for a project task (mirrors `task_tags`).
 * `tasks.assigneeId` stays the scalar "primary" — whenever it's non-null it
 * is also a row here (app-enforced in projectsDb.ts, same as project leads
 * are always also a `project_members` row).
 */
export const taskAssignees = pgTable(
  'task_assignees',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.userId] }),
    index('task_assignees_ws_idx').on(t.workspaceId),
    index('task_assignees_user_idx').on(t.userId),
  ],
);

/** Per-date completion/skip of recurring tasks (RRULE stays on the task). */
export const taskOccurrences = pgTable(
  'task_occurrences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    occurrenceDate: date('occurrence_date').notNull(),
    status: occurrenceStatusEnum('status').notNull(),
    completedAt: timestamptz('completed_at'),
  },
  (t) => [
    uniqueIndex('task_occurrences_task_date_unique').on(t.taskId, t.occurrenceDate),
    index('task_occurrences_ws_idx').on(t.workspaceId),
  ],
);

/** Informational timeline connectors (not a scheduling solver). */
export const taskDependencies = pgTable(
  'task_dependencies',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    predecessorTaskId: uuid('predecessor_task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    successorTaskId: uuid('successor_task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.predecessorTaskId, t.successorTaskId] }),
    index('task_dependencies_ws_idx').on(t.workspaceId),
  ],
);

export const reminders = pgTable(
  'reminders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    remindAt: timestamptz('remind_at').notNull(),
    channel: reminderChannelEnum('channel').notNull().default('inapp'),
    rrule: text('rrule'),
    /** Relative offset (minutes before due) when created from a preset; null = absolute. */
    offsetMinutes: integer('offset_minutes'),
    /** Recipient of the reminder + who set it (fallback resolution in dispatch). */
    createdBy: text('created_by').references(() => users.id, { onDelete: 'cascade' }),
    /** Set exactly once by the idempotent claim UPDATE (plan.md §6.5). */
    dispatchedAt: timestamptz('dispatched_at'),
  },
  (t) => [
    index('reminders_ws_idx').on(t.workspaceId),
    index('reminders_due_open_idx').on(t.remindAt).where(sql`dispatched_at IS NULL`),
  ],
);

// ---------------------------------------------------------------------------
// Notifications & push
// ---------------------------------------------------------------------------

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull().default({}),
    readAt: timestamptz('read_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('notifications_user_read_idx').on(t.userId, t.readAt),
    index('notifications_ws_idx').on(t.workspaceId),
  ],
);

/** User-device-scoped (global like `users`, not tenant-scoped) — plan.md §4. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  keys: jsonb('keys').notNull(), // { p256dh, auth }
  userAgent: text('user_agent'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Habits & focus
// ---------------------------------------------------------------------------

export const habits = pgTable(
  'habits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    frequency: jsonb('frequency').notNull().default({}),
    quantityGoal: doublePrecision('quantity_goal'),
    icon: text('icon'),
    archivedAt: timestamptz('archived_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('habits_ws_owner_idx').on(t.workspaceId, t.ownerUserId)],
);

export const habitLogs = pgTable(
  'habit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    habitId: uuid('habit_id')
      .notNull()
      .references(() => habits.id, { onDelete: 'cascade' }),
    logDate: date('log_date').notNull(),
    value: doublePrecision('value'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('habit_logs_habit_date_unique').on(t.habitId, t.logDate),
    index('habit_logs_ws_idx').on(t.workspaceId),
  ],
);

export const focusRecords = pgTable(
  'focus_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    habitId: uuid('habit_id').references(() => habits.id, { onDelete: 'set null' }),
    type: focusTypeEnum('type').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    durationSec: integer('duration_sec').notNull(),
    completed: boolean('completed').notNull().default(false),
  },
  (t) => [index('focus_records_ws_user_started_idx').on(t.workspaceId, t.userId, t.startedAt)],
);

// ---------------------------------------------------------------------------
// Collaboration
// ---------------------------------------------------------------------------

export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    bodyMd: text('body_md').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('comments_task_created_idx').on(t.taskId, t.createdAt),
    index('comments_ws_idx').on(t.workspaceId),
  ],
);

export const activityLog = pgTable(
  'activity_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    actorId: text('actor_id').references(() => users.id),
    action: text('action').notNull(),
    meta: jsonb('meta').notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('activity_log_ws_created_idx').on(t.workspaceId, t.createdAt),
    index('activity_log_ws_entity_idx').on(t.workspaceId, t.entityType, t.entityId),
  ],
);

/** Stored in Postgres (bytea), 20 MB cap, streamed via StorageAdapter (plan.md §0). */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    size: integer('size').notNull(),
    mime: text('mime').notNull(),
    data: bytea('data').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('attachments_task_idx').on(t.taskId),
    index('attachments_ws_idx').on(t.workspaceId),
  ],
);

// ---------------------------------------------------------------------------
// Filters, calendar subscriptions, stats
// ---------------------------------------------------------------------------

/** Custom smart lists — user_id is the owner (personal entity). */
export const filters = pgTable(
  'filters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    rules: jsonb('rules').notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('filters_ws_user_idx').on(t.workspaceId, t.userId)],
);

export const calendarSubscriptions = pgTable(
  'calendar_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    icalUrl: text('ical_url').notNull(),
    lastFetchedAt: timestamptz('last_fetched_at'),
    /** Last fetch/parse error message; stored on the row, never thrown (plan.md §6.4). */
    lastError: text('last_error'),
    cachedEvents: jsonb('cached_events').notNull().default([]),
  },
  (t) => [index('calendar_subscriptions_ws_user_idx').on(t.workspaceId, t.userId)],
);

/** Wave 3: reusable task structures (title/description/subtasks/checklist/tags in payload). */
export const taskTemplates = pgTable(
  'task_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Template body: { title, descriptionMd?, priority?, tags?: string[], subtasks?: {title}[], checklist?: {text}[], durationMinutes? } */
    payload: jsonb('payload').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('task_templates_ws_owner_idx').on(t.workspaceId, t.ownerUserId)],
);

/**
 * Wave 3: connected external calendars (Google / Microsoft) for two-way sync.
 * Tokens live server-side only; rows are user-scoped like calendar_subscriptions.
 * cached_busy mirrors the iCal pattern: pulled busy blocks the calendar overlay
 * and auto-scheduler read without hitting provider APIs.
 */
export const calendarAccounts = pgTable(
  'calendar_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: calendarProviderEnum('provider').notNull(),
    accountEmail: text('account_email').notNull(),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    tokenExpiresAt: timestamptz('token_expires_at'),
    /** Provider incremental-sync cursor (Google syncToken / MS deltaLink). */
    syncCursor: text('sync_cursor'),
    /** Provider calendar id FlowTick pushes task events into (created on connect). */
    targetCalendarId: text('target_calendar_id'),
    lastSyncedAt: timestamptz('last_synced_at'),
    lastError: text('last_error'),
    cachedBusy: jsonb('cached_busy').notNull().default([]),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('calendar_accounts_ws_user_idx').on(t.workspaceId, t.userId)],
);

/** Pre-aggregated KPI cache written by advisory-locked cron (plan.md §9). */
export const statsRollups = pgTable(
  'stats_rollups',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    period: text('period').notNull(),
    metric: text('metric').notNull(),
    value: doublePrecision('value').notNull(),
    computedAt: timestamptz('computed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.scope, t.period, t.metric] })],
);
