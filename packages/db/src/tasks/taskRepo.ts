/**
 * Task-domain repository (plan.md §6.1, §11): view queries, CRUD, status
 * transitions, trash, recurrence occurrences, batch ops, reorder, counts,
 * subtasks and checklist items.
 *
 * EVERY query goes through the visibility conditions in ./visibility.ts —
 * personal-list tasks are owner-only, project tasks are member-only. A row
 * another user cannot see is indistinguishable from a nonexistent one (404).
 */
import { and, asc, count, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, max, or, sql, type SQL } from 'drizzle-orm';
import {
  advanceDueDate,
  can,
  endOfDayUtc,
  expandOccurrences,
  filterRulesSchema,
  localTimeOfDayMs,
  midpointSort,
  needsRebalance,
  occurrenceDateKey,
  rebalancedSortOrders,
  startOfDayUtc,
  utcInstantForLocalDate,
  withUtcTimeOfDay,
  type BatchTaskInput,
  type CreateTaskInput,
  type ParsedTaskView,
  type ReorderInput,
  type UpdateTaskInput,
} from '@flowtick/shared';
import type { Db } from '../client';
import {
  lists,
  projectMembers,
  projects,
  tags,
  taskAssignees,
  taskOccurrences,
  taskTags,
  tasks,
} from '../schema';
import { logTaskActivity } from './activity';
import { DomainError, notFound } from './errors';
import { assertValidParent } from './subtaskGuards';
import { filterRulesCondition, type FilterWindows } from './filterTranslate';
import {
  OPEN_STATUSES,
  activeTasksCond,
  dateScopedActiveCond,
  dateScopedOpenCond,
  openTasksCond,
  visibleTasksCond,
  type TaskScope,
} from './visibility';

export type TaskRow = typeof tasks.$inferSelect;
export type TaskOccurrenceRow = typeof taskOccurrences.$inferSelect;

/** A task as returned by view queries — recurring tasks may appear once per occurrence. */
export interface TaskViewEntry extends TaskRow {
  /** Set for expanded recurring occurrences ("YYYY-MM-DD"). */
  occurrenceDate?: string;
  /** Number of (non-deleted) child tasks — populated for top-level rows via meta(). */
  subtaskCount?: number;
  /** Of the children, how many are closed (done/wontdo). */
  subtaskDoneCount?: number;
  /** Child tasks (single-level), only populated for top-level rows via meta(). */
  subtasks?: TaskViewEntry[];
  /**
   * Full assignee set (project tasks only; primary `assigneeId` is always a
   * member of this list). Populated for project-task view queries via
   * projectsDb's `withAssignees`.
   */
  assigneeIds?: string[];
}

export interface TaskMeta {
  tagIds: Map<string, string[]>;
  /** parentTaskId -> its child tasks (single-level, non-deleted, sort-ordered). */
  subtasks: Map<string, TaskViewEntry[]>;
  /** parentTaskId -> child count. */
  subtaskCount: Map<string, number>;
  /** parentTaskId -> count of children that are closed (done/wontdo). */
  subtaskDoneCount: Map<string, number>;
}

/**
 * The date-scoped views — the personal Today/Next-7 smart lists and the
 * calendar/timeline `range` feed. Unlike every other view they surface a dated
 * subtask standalone (its own dueAt lands in the window), so they must be
 * returned FLAT: children come back as their own rows and no row carries a
 * nested `subtasks` array (decorate() honors this). Every other view is
 * top-level only with children nested under their parent.
 */
export function isDateScopedView(kind: ParsedTaskView['kind']): boolean {
  return kind === 'today' || kind === 'next7' || kind === 'range';
}

export interface SidebarCountsResult {
  today: number;
  next7: number;
  inbox: number;
  /** Wave 3: open tasks assigned to me + my dated personal tasks (My Work view). */
  mywork: number;
  perList: Record<string, number>;
  perProject: Record<string, number>;
  perTag: Record<string, number>;
}

export interface ViewOptions {
  tz: string;
  now?: Date;
  /** Required for the `range` view (calendar/timeline window). */
  from?: Date;
  to?: Date;
}

export type TaskRepo = ReturnType<typeof taskRepo>;

export function taskRepo(db: Db, scope: TaskScope) {
  const visible = () => visibleTasksCond(db, scope);
  const active = () => activeTasksCond(db, scope);
  const open = () => openTasksCond(db, scope);
  // Item D: today/next7/range scope project tasks to the caller's assignments.
  const activeDateScoped = () => dateScopedActiveCond(db, scope);
  const openDateScoped = () => dateScopedOpenCond(db, scope);

  async function firstOrNull(cond: SQL): Promise<TaskRow | null> {
    const rows = await db.select().from(tasks).where(cond).limit(1);
    return rows[0] ?? null;
  }

  /** Visible task (including trashed — needed for restore/trash detail). */
  async function byId(id: string): Promise<TaskRow | null> {
    return firstOrNull(and(eq(tasks.id, id), visible()) as SQL);
  }

  /** Visible + not deleted, or 404. READ-ONLY — writes must use mustGetWritable. */
  async function mustGetActive(id: string): Promise<TaskRow> {
    const row = await firstOrNull(and(eq(tasks.id, id), active()) as SQL);
    if (!row) throw notFound('Task');
    return row;
  }

  /**
   * SECURITY — visibility is NOT permission.
   *
   * A project task is VISIBLE to every member of that project, but per
   * permissions.ts only its assignee, its creator, the project lead, or a
   * global_admin may MUTATE it (`task.editInProject`). The
   * /v1/projects/:id/tasks/:taskId routes check that explicitly — but the
   * personal /v1/tasks/* surface reaches exactly the same rows, so the guard
   * has to live HERE, below both, where no write path can skip it.
   *
   * Personal-list tasks need no extra check: `active()` already narrows them to
   * the list owner via inOwnListCond, so reaching one proves ownership.
   */
  /** projectId -> leadUserId, memoized so a 200-row batch does one query per project. */
  const leadCache = new Map<string, string | null>();
  async function projectLead(projectId: string): Promise<string | null> {
    const hit = leadCache.get(projectId);
    if (hit !== undefined) return hit;
    const rows = await db
      .select({ leadUserId: projects.leadUserId })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.workspaceId, scope.workspaceId)))
      .limit(1);
    const lead = rows[0]?.leadUserId ?? null;
    leadCache.set(projectId, lead);
    return lead;
  }

  /** SQL condition: caller is one of the task's assignees (primary or not). */
  function assignedToMeCond(): SQL {
    const sub = db
      .select({ one: sql`1` })
      .from(taskAssignees)
      .where(and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.userId, scope.userId)));
    return exists(sub) as SQL;
  }

  async function isAssignee(taskId: string): Promise<boolean> {
    const rows = await db
      .select({ one: sql`1` })
      .from(taskAssignees)
      .where(and(eq(taskAssignees.taskId, taskId), eq(taskAssignees.userId, scope.userId)))
      .limit(1);
    return rows.length > 0;
  }

  async function canWrite(row: TaskRow): Promise<boolean> {
    if (!row.projectId) return true;
    return can(scope.role, 'task.editInProject', {
      // membership is implied: active() already proved the row is visible
      isProjectMember: true,
      isProjectLead: (await projectLead(row.projectId)) === scope.userId,
      isAssignee: await isAssignee(row.id),
      isCreator: row.createdBy === scope.userId,
    });
  }

  async function assertWritable(row: TaskRow): Promise<void> {
    if (!(await canWrite(row))) {
      throw new DomainError(403, 'forbidden', 'Requires permission: task.editInProject');
    }
  }

  /** Visible + not deleted + the caller may mutate it. 404 then 403. */
  async function mustGetWritable(id: string): Promise<TaskRow> {
    const row = await mustGetActive(id);
    await assertWritable(row);
    return row;
  }

  /**
   * SECURITY — a project task may not be re-homed into a personal list.
   *
   * Doing so sets `project_id = NULL`, which makes the row owner-only: it
   * disappears from the project for the lead, every teammate, and global
   * admins, and becomes the mover's private property. That is task theft, not
   * a move, so it is refused outright regardless of role. Moving work out of a
   * project is a project-level operation (delete it, or unassign it there).
   */
  function assertPersonalHomeChangeAllowed(row: TaskRow): void {
    if (row.projectId) {
      throw new DomainError(
        403,
        'forbidden',
        'A project task cannot be moved into a personal list. ' +
          'Remove it from the project first.',
      );
    }
  }

  async function ownedList(listId: string) {
    const rows = await db
      .select()
      .from(lists)
      .where(
        and(
          eq(lists.id, listId),
          eq(lists.workspaceId, scope.workspaceId),
          eq(lists.ownerUserId, scope.userId),
          isNull(lists.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async function inboxList() {
    const rows = await db
      .select()
      .from(lists)
      .where(
        and(
          eq(lists.workspaceId, scope.workspaceId),
          eq(lists.ownerUserId, scope.userId),
          eq(lists.isInbox, true),
          isNull(lists.deletedAt),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) throw new DomainError(409, 'conflict', 'No Inbox list exists for this user');
    return row;
  }

  async function ownedTagIds(candidate: string[]): Promise<string[]> {
    if (candidate.length === 0) return [];
    const rows = await db
      .select({ id: tags.id })
      .from(tags)
      .where(
        and(
          inArray(tags.id, candidate),
          eq(tags.workspaceId, scope.workspaceId),
          eq(tags.ownerUserId, scope.userId),
        ),
      );
    return rows.map((r) => r.id);
  }

  async function visibleProject(projectId: string) {
    const rows = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.workspaceId, scope.workspaceId),
          isNull(projects.deletedAt),
        ),
      )
      .limit(1);
    const project = rows[0];
    if (!project) return null;
    if (scope.role === 'global_admin') return project;
    const member = await db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, scope.userId)))
      .limit(1);
    return member[0] ? project : null;
  }

  async function nextSortOrder(home: { listId: string | null; projectId: string | null }) {
    const homeCond = home.listId
      ? eq(tasks.listId, home.listId)
      : eq(tasks.projectId, home.projectId ?? '');
    const rows = await db
      .select({ maxSort: max(tasks.sortOrder) })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, scope.workspaceId), homeCond, isNull(tasks.deletedAt)));
    return (rows[0]?.maxSort ?? 0) + 1;
  }

  async function replaceTags(taskId: string, tagIdsInput: string[]): Promise<void> {
    const owned = await ownedTagIds(tagIdsInput);
    await db.delete(taskTags).where(eq(taskTags.taskId, taskId));
    if (owned.length > 0) {
      await db
        .insert(taskTags)
        .values(owned.map((tagId) => ({ taskId, tagId, workspaceId: scope.workspaceId })))
        .onConflictDoNothing();
    }
  }

  async function updateRow(id: string, set: Partial<TaskRow>): Promise<TaskRow> {
    const rows = await db
      .update(tasks)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(tasks.id, id), eq(tasks.workspaceId, scope.workspaceId)))
      .returning();
    const row = rows[0];
    if (!row) throw notFound('Task');
    return row;
  }

  function windows(opts: ViewOptions) {
    const now = opts.now ?? new Date();
    return {
      now,
      startToday: startOfDayUtc(opts.tz, now),
      endToday: endOfDayUtc(opts.tz, now),
      startTomorrow: startOfDayUtc(opts.tz, now, 1),
      endTomorrow: endOfDayUtc(opts.tz, now, 1),
      endNext7: endOfDayUtc(opts.tz, now, 7),
    } satisfies FilterWindows & { startToday: Date };
  }

  // -------------------------------------------------------------------------
  // Views
  // -------------------------------------------------------------------------

  async function view(parsed: ParsedTaskView, opts: ViewOptions): Promise<TaskViewEntry[]> {
    const win = windows(opts);
    let cond: SQL;
    let order: SQL[] = [asc(tasks.sortOrder), asc(tasks.createdAt)] as unknown as SQL[];

    switch (parsed.kind) {
      case 'all':
        cond = active();
        break;
      case 'today':
        // Item D: personal dated tasks + project tasks assigned to me only.
        cond = and(openDateScoped(), isNotNull(tasks.dueAt), lte(tasks.dueAt, win.endToday)) as SQL;
        break;
      case 'next7':
        // Item D: personal dated tasks + project tasks assigned to me only.
        cond = and(openDateScoped(), isNotNull(tasks.dueAt), lte(tasks.dueAt, win.endNext7)) as SQL;
        break;
      case 'range': {
        if (!opts.from || !opts.to) {
          throw new DomainError(400, 'invalid_request', 'range view requires from and to');
        }
        // Non-recurring tasks must fall inside [from, to]; recurring tasks are
        // pulled by dueAt <= to and then expanded to their in-window occurrences.
        // Wave 3: auto-scheduled tasks additionally surface by their start_at, so
        // a placement lands on the calendar even when the task's own due date
        // sits outside the visible window (or was preserved further out).
        // Item D: date-scoped visibility — project tasks appear only when
        // assigned to the caller (the auto-scheduler only ever places the
        // caller's own tasks, so its placements stay visible here).
        cond = and(
          activeDateScoped(),
          or(
            and(
              isNotNull(tasks.dueAt),
              lte(tasks.dueAt, opts.to),
              or(isNotNull(tasks.recurrenceRrule), gte(tasks.dueAt, opts.from)),
            ),
            and(
              eq(tasks.autoScheduled, true),
              isNotNull(tasks.startAt),
              gte(tasks.startAt, opts.from),
              lte(tasks.startAt, opts.to),
            ),
          ),
        ) as SQL;
        break;
      }
      case 'inbox': {
        const inbox = await inboxList();
        cond = and(active(), eq(tasks.listId, inbox.id)) as SQL;
        break;
      }
      case 'list': {
        const list = await ownedList(parsed.id);
        if (!list) throw notFound('List');
        cond = and(active(), eq(tasks.listId, parsed.id)) as SQL;
        break;
      }
      case 'tag': {
        const tagRows = await db
          .select({ id: tags.id })
          .from(tags)
          .where(
            and(
              eq(tags.id, parsed.id),
              eq(tags.workspaceId, scope.workspaceId),
              eq(tags.ownerUserId, scope.userId),
            ),
          )
          .limit(1);
        if (!tagRows[0]) throw notFound('Tag');
        const sub = db
          .select({ one: sql`1` })
          .from(taskTags)
          .where(and(eq(taskTags.taskId, tasks.id), eq(taskTags.tagId, parsed.id)));
        cond = and(active(), exists(sub)) as SQL;
        break;
      }
      case 'assigneeMe':
        cond = and(active(), assignedToMeCond()) as SQL;
        break;
      case 'mywork':
        // Asana-style "My Work" (plan.md §4/§5 visibility): open tasks
        // assigned to me (primary or not) across every project I can see,
        // PLUS my own personal tasks that carry a due date. The visibility
        // guard in open() already limits project rows to projects I'm a
        // member of and personal rows to lists I own. Occurrence expansion is
        // intentionally skipped here — the frontend buckets by dueAt, so
        // recurring tasks show their current occurrence once (documented
        // deviation from the next7 expansion).
        cond = and(
          open(),
          or(
            and(isNotNull(tasks.projectId), assignedToMeCond()),
            and(isNotNull(tasks.listId), isNotNull(tasks.dueAt)),
          ),
        ) as SQL;
        order = [asc(tasks.dueAt), asc(tasks.sortOrder)] as unknown as SQL[];
        break;
      case 'completed':
        cond = and(active(), eq(tasks.status, 'done')) as SQL;
        order = [desc(tasks.completedAt)] as unknown as SQL[];
        break;
      case 'wontdo':
        cond = and(active(), eq(tasks.status, 'wontdo')) as SQL;
        order = [desc(tasks.completedAt)] as unknown as SQL[];
        break;
      case 'trash':
        cond = and(visible(), isNotNull(tasks.deletedAt)) as SQL;
        order = [desc(tasks.deletedAt)] as unknown as SQL[];
        break;
      case 'filter': {
        const filterRow = await db.query.filters.findFirst({
          where: (f, { and: fAnd, eq: fEq }) =>
            fAnd(
              fEq(f.id, parsed.id),
              fEq(f.workspaceId, scope.workspaceId),
              fEq(f.userId, scope.userId),
            ),
        });
        if (!filterRow) throw notFound('Filter');
        const rules = filterRulesSchema.parse(filterRow.rules ?? {});
        const ruleCond = filterRulesCondition(db, rules, win);
        cond = (ruleCond ? and(active(), ruleCond) : active()) as SQL;
        break;
      }
    }

    // Subtasks are full task rows. In the non-date views (inbox/list/project/
    // tag/filter + smart/priority views) they never surface as their own entry —
    // the parent carries them (see meta()) and the UI nests them via expand/
    // collapse. Board/detail surfaces load children explicitly. The date-scoped
    // views (today/next7/range — the calendar/timeline feed) are the exception:
    // a subtask whose OWN dueAt lands in the window comes back as its own row/
    // event. decorate() returns those views FLAT (empty `subtasks` arrays) so a
    // dated child never renders twice — once nested under its parent, once
    // standalone.
    if (!isDateScopedView(parsed.kind)) {
      cond = and(cond, isNull(tasks.parentTaskId)) as SQL;
    }

    const rows = await db
      .select()
      .from(tasks)
      .where(cond)
      .orderBy(...(order as unknown as [SQL, ...SQL[]]))
      .limit(1000);

    // Occurrence expansion for the date-window views (plan.md §6.1).
    if (parsed.kind === 'today' || parsed.kind === 'next7') {
      const winStart = win.startToday;
      const winEnd = parsed.kind === 'today' ? win.endToday : win.endNext7;
      return expandRecurringRows(rows, winStart, winEnd);
    }
    // Calendar/timeline range view: one entry per in-window occurrence.
    if (parsed.kind === 'range' && opts.from && opts.to) {
      return expandRangeRows(rows, opts.from, opts.to);
    }
    return rows;
  }

  /**
   * Range expansion for the calendar/timeline (plan.md §6.3/6.4): non-recurring
   * rows pass through (the query already bounded them); recurring rows emit one
   * entry per occurrence strictly inside [from, to], minus completed/skipped
   * dates. Unlike the smart-list expansion, there is no "overdue current
   * occurrence before the window" entry — the window itself is authoritative.
   */
  async function expandRangeRows(
    rows: TaskRow[],
    from: Date,
    to: Date,
  ): Promise<TaskViewEntry[]> {
    const recurring = rows.filter((r) => r.recurrenceRrule && r.dueAt);
    if (recurring.length === 0) return rows;

    const occRows = await db
      .select()
      .from(taskOccurrences)
      .where(inArray(taskOccurrences.taskId, recurring.map((r) => r.id)));
    const excludedByTask = new Map<string, Set<string>>();
    for (const occ of occRows) {
      let set = excludedByTask.get(occ.taskId);
      if (!set) {
        set = new Set();
        excludedByTask.set(occ.taskId, set);
      }
      set.add(occ.occurrenceDate);
    }

    const entries: TaskViewEntry[] = [];
    for (const row of rows) {
      if (!row.recurrenceRrule || !row.dueAt) {
        entries.push(row);
        continue;
      }
      const excluded = excludedByTask.get(row.id) ?? new Set<string>();
      for (const occ of expandOccurrences(row.recurrenceRrule, row.dueAt, from, to, 366)) {
        const key = occurrenceDateKey(occ);
        if (excluded.has(key)) continue;
        entries.push({ ...row, dueAt: occ, occurrenceDate: key });
      }
    }
    return entries;
  }

  async function expandRecurringRows(
    rows: TaskRow[],
    winStart: Date,
    winEnd: Date,
  ): Promise<TaskViewEntry[]> {
    const recurring = rows.filter((r) => r.recurrenceRrule && r.dueAt);
    if (recurring.length === 0) return rows;

    const occRows = await db
      .select()
      .from(taskOccurrences)
      .where(inArray(taskOccurrences.taskId, recurring.map((r) => r.id)));
    const excludedByTask = new Map<string, Set<string>>();
    for (const occ of occRows) {
      let set = excludedByTask.get(occ.taskId);
      if (!set) {
        set = new Set();
        excludedByTask.set(occ.taskId, set);
      }
      set.add(occ.occurrenceDate);
    }

    const entries: TaskViewEntry[] = [];
    for (const row of rows) {
      if (!row.recurrenceRrule || !row.dueAt) {
        entries.push(row);
        continue;
      }
      const excluded = excludedByTask.get(row.id) ?? new Set<string>();
      const due = row.dueAt;
      const seen = new Set<string>();
      // Overdue current occurrence (before the window) shows as itself.
      if (due < winStart && !excluded.has(occurrenceDateKey(due))) {
        entries.push({ ...row, occurrenceDate: occurrenceDateKey(due) });
        seen.add(occurrenceDateKey(due));
      }
      const from = due > winStart ? due : winStart;
      for (const occ of expandOccurrences(row.recurrenceRrule, due, from, winEnd)) {
        const key = occurrenceDateKey(occ);
        if (excluded.has(key) || seen.has(key)) continue;
        seen.add(key);
        entries.push({ ...row, dueAt: occ, occurrenceDate: key });
      }
    }
    return entries;
  }

  /** True when a task row is closed (done/wontdo) — the same predicate that
   * distinguishes open from closed everywhere else (see OPEN_STATUSES). */
  const isClosed = (row: TaskRow): boolean =>
    !(OPEN_STATUSES as readonly string[]).includes(row.status);

  /** Batch-load tags + child tasks (subtasks) for a set of top-level task ids. */
  async function meta(taskIds: string[]): Promise<TaskMeta> {
    const result: TaskMeta = {
      tagIds: new Map(),
      subtasks: new Map(),
      subtaskCount: new Map(),
      subtaskDoneCount: new Map(),
    };
    if (taskIds.length === 0) return result;

    const [tagRows, childRows] = await Promise.all([
      db
        .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
        .from(taskTags)
        .where(and(inArray(taskTags.taskId, taskIds), eq(taskTags.workspaceId, scope.workspaceId))),
      db
        .select()
        .from(tasks)
        .where(and(inArray(tasks.parentTaskId, taskIds), isNull(tasks.deletedAt)))
        .orderBy(asc(tasks.sortOrder), asc(tasks.createdAt)),
    ]);
    for (const row of tagRows) {
      const arr = result.tagIds.get(row.taskId) ?? [];
      arr.push(row.tagId);
      result.tagIds.set(row.taskId, arr);
    }
    for (const child of childRows) {
      const parentId = child.parentTaskId;
      if (!parentId) continue;
      const arr = result.subtasks.get(parentId) ?? [];
      arr.push(child);
      result.subtasks.set(parentId, arr);
      result.subtaskCount.set(parentId, (result.subtaskCount.get(parentId) ?? 0) + 1);
      if (isClosed(child)) {
        result.subtaskDoneCount.set(parentId, (result.subtaskDoneCount.get(parentId) ?? 0) + 1);
      }
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------------------

  async function create(input: CreateTaskInput): Promise<TaskRow> {
    let listId: string | null = null;
    let projectId: string | null = null;
    if (input.projectId) {
      const project = await visibleProject(input.projectId);
      if (!project) throw notFound('Project');
      projectId = project.id;
    } else if (input.listId) {
      const list = await ownedList(input.listId);
      if (!list) throw notFound('List');
      listId = list.id;
    } else {
      listId = (await inboxList()).id;
    }

    if (input.parentTaskId) {
      await assertValidParent(db, input.parentTaskId, {
        workspaceId: scope.workspaceId,
        listId,
        projectId,
      });
    }

    const sortOrder = input.sortOrder ?? (await nextSortOrder({ listId, projectId }));
    const rows = await db
      .insert(tasks)
      .values({
        workspaceId: scope.workspaceId,
        listId,
        projectId,
        parentTaskId: input.parentTaskId ?? null,
        title: input.title,
        descriptionMd: input.descriptionMd ?? null,
        priority: input.priority ?? 'none',
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        startAt: input.startAt ? new Date(input.startAt) : null,
        isAllDay: input.isAllDay ?? false,
        tz: input.tz ?? null,
        isFloating: input.isFloating ?? false,
        recurrenceRrule: input.recurrenceRrule ?? null,
        repeatFrom: input.repeatFrom ?? 'due',
        durationMinutes: input.durationMinutes ?? null,
        sortOrder,
        createdBy: scope.userId,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('task insert returned no row');

    if (input.tagIds && input.tagIds.length > 0) {
      await replaceTags(row.id, input.tagIds);
    }
    await logTaskActivity(db, {
      workspaceId: scope.workspaceId,
      taskId: row.id,
      actorId: scope.userId,
      action: 'created',
    });
    return row;
  }

  function statusTransitionSet(
    from: TaskRow['status'],
    to: TaskRow['status'],
    now: Date,
  ): Partial<TaskRow> {
    const set: Partial<TaskRow> = { status: to };
    if (to === 'done' || to === 'wontdo') set.completedAt = now;
    else set.completedAt = null;
    return from === to ? {} : set;
  }

  async function logStatusTransition(
    taskId: string,
    from: TaskRow['status'],
    to: TaskRow['status'],
  ): Promise<void> {
    if (from === to) return;
    const action =
      to === 'done'
        ? 'completed'
        : to === 'wontdo'
          ? 'wontdo'
          : from === 'done' || from === 'wontdo'
            ? 'restarted'
            : 'status_changed';
    await logTaskActivity(db, {
      workspaceId: scope.workspaceId,
      taskId,
      actorId: scope.userId,
      action,
      meta: { from, to },
    });
  }

  async function update(id: string, patch: UpdateTaskInput): Promise<TaskRow> {
    const row = await mustGetWritable(id);
    const now = new Date();
    const set: Partial<TaskRow> = {};

    if (patch.title !== undefined) set.title = patch.title;
    if (patch.descriptionMd !== undefined) set.descriptionMd = patch.descriptionMd;
    if (patch.priority !== undefined) set.priority = patch.priority;
    if (patch.dueAt !== undefined) set.dueAt = patch.dueAt === null ? null : new Date(patch.dueAt);
    if (patch.startAt !== undefined)
      set.startAt = patch.startAt === null ? null : new Date(patch.startAt);
    if (patch.isAllDay !== undefined) set.isAllDay = patch.isAllDay;
    if (patch.tz !== undefined) set.tz = patch.tz;
    if (patch.isFloating !== undefined) set.isFloating = patch.isFloating;
    if (patch.recurrenceRrule !== undefined) set.recurrenceRrule = patch.recurrenceRrule;
    if (patch.repeatFrom !== undefined) set.repeatFrom = patch.repeatFrom;
    if (patch.durationMinutes !== undefined) set.durationMinutes = patch.durationMinutes;
    if (patch.sortOrder !== undefined) set.sortOrder = patch.sortOrder;

    if (patch.listId !== undefined) {
      assertPersonalHomeChangeAllowed(row);
      const list = await ownedList(patch.listId);
      if (!list) throw notFound('List');
      set.listId = list.id;
      set.projectId = null;
    }
    if (patch.status !== undefined) {
      Object.assign(set, statusTransitionSet(row.status, patch.status, now));
    }

    if (patch.parentTaskId !== undefined) {
      if (patch.parentTaskId !== null) {
        if (patch.parentTaskId === id) {
          throw new DomainError(400, 'invalid_request', 'A task cannot be its own parent');
        }
        // A task that already has children cannot become a child itself (single-level).
        const kids = await db
          .select({ one: sql`1` })
          .from(tasks)
          .where(and(eq(tasks.parentTaskId, id), isNull(tasks.deletedAt)))
          .limit(1);
        if (kids[0]) {
          throw new DomainError(400, 'invalid_request', 'A parent task cannot become a subtask');
        }
        // Validate against this task's effective home (after any listId change in this patch).
        const effectiveListId = set.listId !== undefined ? set.listId : row.listId;
        const effectiveProjectId = set.listId !== undefined ? null : row.projectId;
        await assertValidParent(db, patch.parentTaskId, {
          workspaceId: scope.workspaceId,
          listId: effectiveListId,
          projectId: effectiveProjectId,
        });
      }
      set.parentTaskId = patch.parentTaskId;
    }

    const updated = Object.keys(set).length > 0 ? await updateRow(id, set) : row;
    if (patch.tagIds !== undefined) {
      await replaceTags(id, patch.tagIds);
    }
    if (patch.status !== undefined) {
      await logStatusTransition(id, row.status, patch.status);
    }
    return updated;
  }

  async function complete(id: string): Promise<TaskRow> {
    const row = await mustGetWritable(id);
    const now = new Date();
    // Completing a recurring task's checkbox = completing the current occurrence.
    if (row.recurrenceRrule && row.dueAt) {
      return actOnOccurrence(id, occurrenceDateKey(row.dueAt), 'completed');
    }
    if (row.status === 'done') return row;
    const updated = await updateRow(id, { status: 'done', completedAt: now });
    await logStatusTransition(id, row.status, 'done');
    return updated;
  }

  async function wontdo(id: string): Promise<TaskRow> {
    const row = await mustGetWritable(id);
    if (row.status === 'wontdo') return row;
    const updated = await updateRow(id, { status: 'wontdo', completedAt: new Date() });
    await logStatusTransition(id, row.status, 'wontdo');
    return updated;
  }

  async function restart(id: string): Promise<TaskRow> {
    const row = await mustGetWritable(id);
    if (row.status === 'open') return row;
    const updated = await updateRow(id, { status: 'open', completedAt: null });
    await logStatusTransition(id, row.status, 'open');
    return updated;
  }

  async function softDelete(id: string): Promise<TaskRow> {
    const row = await mustGetWritable(id);
    const deletedAt = new Date();
    const updated = await updateRow(id, { deletedAt });
    // Cascade: soft-delete this task's children so they leave every active view
    // with their parent (mirrors the ON DELETE CASCADE for a hard delete).
    await db
      .update(tasks)
      .set({ deletedAt, updatedAt: deletedAt })
      .where(
        and(
          eq(tasks.parentTaskId, id),
          eq(tasks.workspaceId, scope.workspaceId),
          isNull(tasks.deletedAt),
        ),
      );
    await logTaskActivity(db, {
      workspaceId: scope.workspaceId,
      taskId: row.id,
      actorId: scope.userId,
      action: 'deleted',
    });
    return updated;
  }

  // NOTE: restore() intentionally does NOT auto-restore children — a restored
  // parent comes back childless and subtasks are restored individually if
  // wanted. Keeps the trash model simple and predictable.
  async function restore(id: string): Promise<TaskRow> {
    const row = await byId(id);
    if (!row || !row.deletedAt) throw notFound('Task');
    await assertWritable(row);
    const updated = await updateRow(id, { deletedAt: null });
    await logTaskActivity(db, {
      workspaceId: scope.workspaceId,
      taskId: row.id,
      actorId: scope.userId,
      action: 'restored',
    });
    return updated;
  }

  // -------------------------------------------------------------------------
  // Recurrence occurrences
  // -------------------------------------------------------------------------

  async function actOnOccurrence(
    id: string,
    dateKey: string,
    mode: 'completed' | 'skipped',
  ): Promise<TaskRow> {
    const row = await mustGetWritable(id);
    if (!row.recurrenceRrule || !row.dueAt) {
      throw new DomainError(409, 'conflict', 'Task is not recurring');
    }
    const now = new Date();
    const occurrence = withUtcTimeOfDay(new Date(`${dateKey}T00:00:00.000Z`), row.dueAt);

    const inserted = await db
      .insert(taskOccurrences)
      .values({
        workspaceId: scope.workspaceId,
        taskId: row.id,
        occurrenceDate: dateKey,
        status: mode,
        completedAt: mode === 'completed' ? now : null,
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted[0]) {
      throw new DomainError(409, 'conflict', 'Occurrence already completed or skipped');
    }

    const occRows = await db
      .select({ occurrenceDate: taskOccurrences.occurrenceDate })
      .from(taskOccurrences)
      .where(eq(taskOccurrences.taskId, row.id));
    const excluded = new Set(occRows.map((o) => o.occurrenceDate));

    const next = advanceDueDate({
      rruleText: row.recurrenceRrule,
      repeatFrom: row.repeatFrom,
      dueAt: row.dueAt,
      occurrence,
      // Skips advance relative to the skipped occurrence, not wall clock.
      completedAt: mode === 'completed' ? now : occurrence,
      excludedDateKeys: excluded,
    });

    const updated = next
      ? await updateRow(id, { dueAt: next, status: 'open', completedAt: null })
      : await updateRow(id, { status: 'done', completedAt: now });

    await logTaskActivity(db, {
      workspaceId: scope.workspaceId,
      taskId: row.id,
      actorId: scope.userId,
      action: mode === 'completed' ? 'occurrence_completed' : 'occurrence_skipped',
      meta: { date: dateKey, nextDueAt: next ? next.toISOString() : null },
    });
    return updated;
  }

  // -------------------------------------------------------------------------
  // Batch + reorder
  // -------------------------------------------------------------------------

  async function batch(input: BatchTaskInput, opts: ViewOptions): Promise<string[]> {
    const visibleRows = await db
      .select()
      .from(tasks)
      .where(and(inArray(tasks.id, input.ids), active()));
    if (visibleRows.length === 0) return [];

    // SECURITY: `move` re-homes into a personal list (project_id -> NULL), which
    // is never allowed for a project task. Check that against the VISIBLE rows,
    // before the writability filter below — otherwise an attempt to move rows
    // the caller also can't edit would be silently filtered to a no-op 200,
    // hiding the refusal. Any project task in the selection fails the whole call.
    if (input.op === 'move') {
      const projectTask = visibleRows.find((r) => r.projectId);
      if (projectTask) assertPersonalHomeChangeAllowed(projectTask);
    }

    // SECURITY: a bulk op must not become a way around task.editInProject.
    // Rows the caller may not mutate are dropped, and the returned id list
    // reflects only what actually changed — so a caller can never mistake a
    // silently-skipped row for a successful edit.
    const rows: TaskRow[] = [];
    for (const row of visibleRows) {
      if (await canWrite(row)) rows.push(row);
    }
    if (rows.length === 0) return [];

    const now = new Date();

    switch (input.op) {
      case 'postpone': {
        for (const row of rows) {
          if (!row.dueAt) continue;
          const timeOfDay = localTimeOfDayMs(opts.tz, row.dueAt);
          const nextDue = utcInstantForLocalDate(opts.tz, input.toDate, timeOfDay);
          await updateRow(row.id, { dueAt: nextDue });
          await logTaskActivity(db, {
            workspaceId: scope.workspaceId,
            taskId: row.id,
            actorId: scope.userId,
            action: 'postponed',
            meta: { from: row.dueAt.toISOString(), to: nextDue.toISOString() },
          });
        }
        break;
      }
      case 'edit': {
        for (const row of rows) {
          const set: Partial<TaskRow> = {};
          if (input.patch.priority !== undefined) set.priority = input.patch.priority;
          if (input.patch.dueAt !== undefined)
            set.dueAt = input.patch.dueAt === null ? null : new Date(input.patch.dueAt);
          if (input.patch.status !== undefined) {
            Object.assign(set, statusTransitionSet(row.status, input.patch.status, now));
          }
          if (Object.keys(set).length > 0) await updateRow(row.id, set);
          if (input.patch.status !== undefined) {
            await logStatusTransition(row.id, row.status, input.patch.status);
          }
        }
        break;
      }
      case 'move': {
        const list = await ownedList(input.listId);
        if (!list) throw notFound('List');
        for (const row of rows) {
          await updateRow(row.id, { listId: list.id, projectId: null });
          await logTaskActivity(db, {
            workspaceId: scope.workspaceId,
            taskId: row.id,
            actorId: scope.userId,
            action: 'moved',
            meta: { toListId: list.id },
          });
        }
        break;
      }
    }
    return rows.map((r) => r.id);
  }

  async function rebalanceContainer(row: TaskRow): Promise<void> {
    const homeCond = row.listId
      ? eq(tasks.listId, row.listId)
      : eq(tasks.projectId, row.projectId ?? '');
    const siblings = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, scope.workspaceId), homeCond, isNull(tasks.deletedAt)))
      .orderBy(asc(tasks.sortOrder), asc(tasks.createdAt));
    const orders = rebalancedSortOrders(siblings.length);
    for (let i = 0; i < siblings.length; i += 1) {
      const sibling = siblings[i];
      const order = orders[i];
      if (!sibling || order === undefined) continue;
      await db.update(tasks).set({ sortOrder: order }).where(eq(tasks.id, sibling.id));
    }
  }

  async function reorder(id: string, ref: ReorderInput): Promise<TaskRow> {
    const moved = await mustGetWritable(id);
    const load = async (refId: string): Promise<TaskRow> => {
      const row = await firstOrNull(and(eq(tasks.id, refId), active()) as SQL);
      if (!row) throw notFound('Task');
      return row;
    };
    let above = ref.afterId ? await load(ref.afterId) : null;
    let below = ref.beforeId ? await load(ref.beforeId) : null;

    if (needsRebalance(above?.sortOrder ?? null, below?.sortOrder ?? null)) {
      await rebalanceContainer(moved);
      above = ref.afterId ? await load(ref.afterId) : null;
      below = ref.beforeId ? await load(ref.beforeId) : null;
    }
    const sortOrder = midpointSort(above?.sortOrder ?? null, below?.sortOrder ?? null);
    return updateRow(id, { sortOrder });
  }

  // -------------------------------------------------------------------------
  // Sidebar counts
  // -------------------------------------------------------------------------

  async function sidebarCounts(opts: ViewOptions): Promise<SidebarCountsResult> {
    const win = windows(opts);
    const openCond = open();
    // Item D: today/next7 badges must match their views — project tasks only
    // when assigned to me. perList/perProject/perTag/inbox keep full visibility.
    const openScopedCond = openDateScoped();

    const [todayRows, next7Rows, myworkRows, perListRows, perProjectRows, perTagRows, inboxRows] =
      await Promise.all([
        db
          .select({ n: count() })
          .from(tasks)
          .where(
            and(
              openScopedCond,
              // Date views surface dated children standalone, so their badges
              // count children too (no parentTaskId exclusion here).
              isNotNull(tasks.dueAt),
              lte(tasks.dueAt, win.endToday),
            ),
          ),
        db
          .select({ n: count() })
          .from(tasks)
          .where(
            and(
              openScopedCond,
              isNotNull(tasks.dueAt),
              lte(tasks.dueAt, win.endNext7),
            ),
          ),
        db
          .select({ n: count() })
          .from(tasks)
          .where(
            and(
              openCond,
              isNull(tasks.parentTaskId),
              or(
                and(isNotNull(tasks.projectId), assignedToMeCond()),
                and(isNotNull(tasks.listId), isNotNull(tasks.dueAt)),
              ),
            ),
          ),
        db
          .select({ listId: tasks.listId, n: count() })
          .from(tasks)
          .where(and(openCond, isNull(tasks.parentTaskId), isNotNull(tasks.listId)))
          .groupBy(tasks.listId),
        db
          .select({ projectId: tasks.projectId, n: count() })
          .from(tasks)
          .where(and(openCond, isNull(tasks.parentTaskId), isNotNull(tasks.projectId)))
          .groupBy(tasks.projectId),
        db
          .select({ tagId: taskTags.tagId, n: count() })
          .from(taskTags)
          .innerJoin(tasks, eq(taskTags.taskId, tasks.id))
          .innerJoin(tags, eq(taskTags.tagId, tags.id))
          .where(and(openCond, isNull(tasks.parentTaskId), eq(tags.ownerUserId, scope.userId)))
          .groupBy(taskTags.tagId),
        db
          .select({ id: lists.id })
          .from(lists)
          .where(
            and(
              eq(lists.workspaceId, scope.workspaceId),
              eq(lists.ownerUserId, scope.userId),
              eq(lists.isInbox, true),
              isNull(lists.deletedAt),
            ),
          )
          .limit(1),
      ]);

    const perList: Record<string, number> = {};
    for (const row of perListRows) if (row.listId) perList[row.listId] = row.n;
    const perProject: Record<string, number> = {};
    for (const row of perProjectRows) if (row.projectId) perProject[row.projectId] = row.n;
    const perTag: Record<string, number> = {};
    for (const row of perTagRows) perTag[row.tagId] = row.n;
    const inboxId = inboxRows[0]?.id;

    return {
      today: todayRows[0]?.n ?? 0,
      next7: next7Rows[0]?.n ?? 0,
      mywork: myworkRows[0]?.n ?? 0,
      inbox: inboxId ? (perList[inboxId] ?? 0) : 0,
      perList,
      perProject,
      perTag,
    };
  }

  return {
    byId,
    mustGetActive,
    inboxList,
    view,
    meta,
    create,
    update,
    complete,
    wontdo,
    restart,
    softDelete,
    restore,
    actOnOccurrence,
    batch,
    reorder,
    sidebarCounts,
  };
}
