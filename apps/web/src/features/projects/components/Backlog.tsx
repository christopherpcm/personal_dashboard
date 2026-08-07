/**
 * Backlog (plan.md §7.3): project tasks with no sprint. Create-task input
 * (project-scoped POST /v1/projects/:id/tasks), add-to-sprint, and inline
 * assignee + estimate-points editing. Row actions are gated per-task by
 * canEditTask / canAssign / canManageSprint (backend is authoritative).
 */
import { ChevronDown, ChevronRight, CornerDownLeft, ListTree, Plus } from 'lucide-react';
import { useState } from 'react';

import { ApiError } from '../../../lib/api/client';
import { parseProjectTaskInput } from '../../../lib/quickadd/parse';
import { useBreakpoint } from '../../../lib/useBreakpoint';
import {
  useAssignProjectTask,
  useCreateProjectTask,
  useSetProjectTaskAssignees,
  useSetTaskSprint,
  useUpdateProjectTask,
} from '../hooks';
import type { ProjectPermCtx, TaskPermCtx } from '../permissions';
import { canAssign, canCreateTask, canEditTask, canManageSprint } from '../permissions';
import type { ApiSprint, ProjectLabel, ProjectMember, ProjectTask } from '../types';
import { AssigneePicker } from './AssigneePicker';
import { filterTasksByLabel, type LabelFilter } from './LabelSwitcher';
import { PointsEditor } from './PointsEditor';
import { LabelChip, PriorityRing } from './ui';

function AddToSprint({
  projectId,
  taskId,
  sprints,
  disabled,
}: {
  projectId: string;
  taskId: string;
  sprints: ApiSprint[];
  disabled: boolean;
}) {
  const setSprint = useSetTaskSprint(projectId);
  const targets = sprints.filter((s) => s.status !== 'completed');
  if (targets.length === 0) return null;
  return (
    <select
      aria-label="Add to sprint"
      disabled={disabled || setSprint.isPending}
      defaultValue=""
      onChange={(e) => {
        const sprintId = e.target.value;
        if (sprintId) setSprint.mutate({ taskId, sprintId });
        e.currentTarget.value = '';
      }}
      className="rounded border border-border bg-canvas px-1.5 py-1 text-xs text-muted outline-none focus:border-accent disabled:opacity-50"
    >
      <option value="" disabled>
        + Sprint
      </option>
      {targets.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}

function BacklogRow({
  projectId,
  task,
  members,
  labels,
  sprints,
  perm,
  onOpen,
  isPhone,
  depth = 0,
  expanded = false,
  onToggleExpand,
}: {
  projectId: string;
  task: ProjectTask;
  members: ProjectMember[];
  labels: ProjectLabel[];
  sprints: ApiSprint[];
  perm: ProjectPermCtx & { userId?: string };
  onOpen: (id: string) => void;
  /** Phone tier (<640): the secondary meta group is hidden, so the sprint
   * control renders on its own instead of inside that group. */
  isPhone: boolean;
  /** Indent depth (child rows render at depth 1). */
  depth?: number;
  /** Whether this parent's subtasks are currently revealed. */
  expanded?: boolean;
  /** Toggles the parent's subtask reveal; absent = no caret. */
  onToggleExpand?: () => void;
}) {
  const assign = useAssignProjectTask(projectId);
  const setAssignees = useSetProjectTaskAssignees(projectId);
  const update = useUpdateProjectTask(projectId);
  const subtaskCount = task.subtaskCount ?? 0;
  const subtaskDoneCount = task.subtaskDoneCount ?? 0;
  const showCaret = subtaskCount > 0 && !!onToggleExpand;
  const label = task.projectLabelId ? (labels.find((l) => l.id === task.projectLabelId) ?? null) : null;
  // Same "closed" treatment as the personal list's TaskRow.tsx.
  const done = task.status === 'done' || task.status === 'wontdo';

  return (
    <div
      className="group flex h-10 items-center gap-3 rounded px-2.5 hover:bg-surface-hover"
      style={{ marginLeft: depth ? depth * 16 : undefined }}
    >
      {showCaret && (
        <button
          aria-label={expanded ? 'Collapse subtasks' : 'Expand subtasks'}
          aria-expanded={expanded}
          onClick={onToggleExpand}
          className="flex h-4 w-4 shrink-0 items-center justify-center text-muted hover:text-text"
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      )}
      <PriorityRing priority={task.priority} />
      <button
        onClick={() => onOpen(task.id)}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[14px] text-text"
      >
        <span
          className={`min-w-0 truncate ${done ? 'text-faint line-through decoration-[#5C5C5C]' : ''}`}
        >
          {task.title}
        </span>
        {label && <LabelChip label={label} className="shrink-0" />}
        {subtaskCount > 0 && (
          <span
            title={`${subtaskDoneCount}/${subtaskCount} subtasks`}
            className="flex shrink-0 items-center gap-0.5 rounded-sm bg-surface-hover px-1 text-[11px] text-muted"
          >
            <ListTree size={11} />
            {subtaskDoneCount}/{subtaskCount}
          </span>
        )}
      </button>
      {/* The backlog row is the ONLY place that moves a task into a sprint, so
          the compact sprint control stays visible on phone — it renders here
          instead of inside the meta group below, which phone hides. */}
      {isPhone && canManageSprint(perm) && (
        <AddToSprint projectId={projectId} taskId={task.id} sprints={sprints} disabled={false} />
      )}
      {/* Secondary row meta (points / assignee) is hidden on phone so title +
          priority + subtask badge stay legible; visible from sm up (plan Phase 4,
          Task 4.3). Editing stays reachable in task detail. */}
      <div
        className={`hidden shrink-0 items-center gap-2 sm:flex ${
          done ? 'opacity-60' : 'opacity-80 group-hover:opacity-100'
        }`}
      >
        {!isPhone && canManageSprint(perm) && (
          <AddToSprint
            projectId={projectId}
            taskId={task.id}
            sprints={sprints}
            disabled={false}
          />
        )}
        <PointsEditor
          value={task.estimatePoints}
          disabled={!canEditTaskRow(perm, task)}
          onChange={(points) => update.mutate({ taskId: task.id, patch: { estimatePoints: points } })}
        />
        <AssigneePicker
          members={members}
          assigneeIds={task.assigneeIds}
          primaryAssigneeId={task.assigneeId}
          disabled={!canAssign(perm)}
          onToggle={(userId) => {
            const next = task.assigneeIds.includes(userId)
              ? task.assigneeIds.filter((id) => id !== userId)
              : [...task.assigneeIds, userId];
            setAssignees.mutate({ taskId: task.id, assigneeIds: next });
          }}
          onMakePrimary={(userId) => assign.mutate({ taskId: task.id, assigneeId: userId })}
          size={22}
        />
      </div>
    </div>
  );
}

/** Per-row edit check needs the caller's user id, carried on `perm` via a hack-free path. */
function canEditTaskRow(perm: ProjectPermCtx & { userId?: string }, task: ProjectTask): boolean {
  const ctx: TaskPermCtx = {
    role: perm.role,
    isLead: perm.isLead,
    isMember: perm.isMember,
    isAssignee: perm.userId != null && task.assigneeIds.includes(perm.userId),
    isCreator: perm.userId != null && task.createdBy === perm.userId,
  };
  return canEditTask(ctx);
}

export function Backlog({
  projectId,
  tasks,
  members,
  labels,
  sprints,
  perm,
  labelFilter = 'all',
  onOpenTask,
}: {
  projectId: string;
  tasks: ProjectTask[];
  members: ProjectMember[];
  labels: ProjectLabel[];
  sprints: ApiSprint[];
  /** Label switcher selection, shared with the board. Applied to top-level rows. */
  labelFilter?: LabelFilter;
  perm: ProjectPermCtx & { userId?: string };
  onOpenTask: (id: string) => void;
}) {
  const create = useCreateProjectTask(projectId);
  const { isPhone } = useBreakpoint();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const mayCreate = canCreateTask(perm);

  // Per-parent subtask reveal. Default expanded → track the collapsed set.
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<Set<string>>(() => new Set());
  const toggleSubtasks = (id: string) =>
    setCollapsedSubtasks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = () => {
    const t = title.trim();
    if (!t || create.isPending) return;
    setError(null);
    // Reuse the quick-add parser for dates (chrono) + !priority only. #tag and
    // ~list stay literal in project context (tags/lists are personal-scoped).
    const { title: parsedTitle, dueAt, priority } = parseProjectTaskInput(t);
    create.mutate(
      {
        title: parsedTitle || t,
        dueAt: dueAt ?? undefined,
        priority,
        // Filtered to one label? Create into it so the new row stays visible.
        ...(labelFilter !== 'all' && labelFilter !== 'unlabeled'
          ? { projectLabelId: labelFilter }
          : {}),
      },
      {
        onSuccess: () => setTitle(''),
        onError: (err) =>
          setError(err instanceof ApiError ? err.message : 'Could not create task'),
      },
    );
  };

  // Filter before rendering; subtasks stay with their (matching) parent row.
  // Open tasks first (newest created on top); done/wontdo sink to the bottom
  // as a group (same "closed" grouping TaskRow.tsx uses for the personal list).
  const sorted = [...filterTasksByLabel(tasks, labelFilter)].sort((a, b) => {
    const aClosed = a.status === 'done' || a.status === 'wontdo';
    const bClosed = b.status === 'done' || b.status === 'wontdo';
    if (aClosed !== bClosed) return aClosed ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {mayCreate && (
        <div className="mb-2">
          <div className="flex items-center gap-2 rounded-md border border-border bg-canvas px-2.5">
            <Plus size={15} className="text-muted" />
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
              }}
              placeholder="Add a task to the backlog"
              className="h-10 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-faint"
            />
            {title.trim() && (
              <button
                onClick={submit}
                aria-label="Add task"
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-accent"
              >
                <CornerDownLeft size={13} />
              </button>
            )}
          </div>
          {title.trim() && (
            <span className="mt-1 block px-1 text-[11px] text-faint">
              Try “tomorrow 9am !high” — dates &amp; priority are parsed
            </span>
          )}
        </div>
      )}
      {error && <p className="mb-2 text-xs text-danger">{error}</p>}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {sorted.length === 0 ? (
          <div className="flex h-40 items-center justify-center text-sm text-faint">
            No backlog tasks. {mayCreate ? 'Add one above.' : ''}
          </div>
        ) : (
          sorted.map((task) => {
            const expanded = !collapsedSubtasks.has(task.id);
            const children = expanded ? (task.subtasks ?? []) : [];
            return (
              <div key={task.id}>
                <BacklogRow
                  projectId={projectId}
                  task={task}
                  members={members}
                  labels={labels}
                  sprints={sprints}
                  perm={perm}
                  onOpen={onOpenTask}
                  isPhone={isPhone}
                  expanded={expanded}
                  onToggleExpand={() => toggleSubtasks(task.id)}
                />
                {children.map((child) => (
                  <BacklogRow
                    key={child.id}
                    projectId={projectId}
                    task={child}
                    members={members}
                    labels={labels}
                    sprints={sprints}
                    perm={perm}
                    onOpen={onOpenTask}
                    isPhone={isPhone}
                    depth={1}
                  />
                ))}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
