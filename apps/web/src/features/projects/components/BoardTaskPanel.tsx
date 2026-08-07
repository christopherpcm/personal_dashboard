/**
 * BoardTaskPanel (plan.md §7.4/§7.5) — the OWN slide-in panel for board/backlog
 * cards (DetailPanel.tsx is untouched — the personal panel is a sibling). Edits
 * title, description, status, priority, dates, estimated duration, estimate
 * points, and assignee; manages subtasks + a checklist; shows the comments
 * thread with @mention autocomplete over project members.
 *
 * Field/subtask/checklist edits are gated by canEditTask (assignee, creator,
 * lead, or global admin); assignment by canAssign; comments by canComment. The
 * backend is authoritative and its errors surface inline.
 *
 * DELIBERATELY NO tags here: tags are a personal, owner-scoped organizer
 * (invisible to teammates), so they never appear on a shared project task.
 */
import { format } from 'date-fns';
import {
  Calendar as CalendarIcon,
  Check,
  Clock,
  CornerDownRight,
  Flag,
  ListTree,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError } from '../../../lib/api/client';
import { SubtaskSection } from '../../../components/detail/SubtaskSection';
import { DatePickerPopover } from '../../views/DatePickerPopover';
import { CopyLinkButton } from '../../tasklinks/CopyLinkButton';
import {
  useAssignProjectTask,
  useComments,
  useCreateComment,
  useCreateProjectTask,
  useProjectLabels,
  useProjectTask,
  useSetProjectTaskAssignees,
  useUpdateProjectTask,
} from '../hooks';
import type { ProjectPermCtx, TaskPermCtx } from '../permissions';
import { canAssign, canComment, canEditTask } from '../permissions';
import type { ProjectMember, ProjectTaskPriority, ProjectTaskStatus } from '../types';
import { STATUS_LABELS, memberLabel } from '../types';
import { AssigneePicker } from './AssigneePicker';
import { CommentComposer } from './CommentComposer';
import { PointsEditor } from './PointsEditor';
import { LabelDot, labelColorOf } from './ui';

const STATUS_ORDER: ProjectTaskStatus[] = ['open', 'in_progress', 'review', 'done', 'wontdo'];

const FLAG: Record<ProjectTaskPriority, string> = {
  high: 'text-p-high',
  med: 'text-p-med',
  low: 'text-p-low',
  none: 'text-muted',
};

const PRIORITIES: { value: ProjectTaskPriority; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'med', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' },
];

const DURATION_CHIPS = [15, 30, 60, 120];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-5 py-2.5">
      <span className="w-20 shrink-0 text-xs font-medium text-muted">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Section({ icon, label, children }: { icon: ReactNode; label: string; children?: ReactNode }) {
  return (
    <div className="border-t border-border px-5 py-3">
      <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

/** Estimated-duration control: quick chips + a free-entry minutes input. */
function DurationEditor({
  value,
  disabled,
  onChange,
}: {
  value: number | null;
  disabled: boolean;
  onChange: (minutes: number | null) => void;
}) {
  const [draft, setDraft] = useState(value != null ? String(value) : '');
  useEffect(() => setDraft(value != null ? String(value) : ''), [value]);
  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      if (value != null) onChange(null);
      return;
    }
    const n = Number(trimmed);
    if (Number.isFinite(n) && n >= 0 && Math.round(n) !== value) onChange(Math.round(n));
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {DURATION_CHIPS.map((m) => (
        <button
          key={m}
          disabled={disabled}
          onClick={() => onChange(m)}
          className={`rounded px-2 py-1 text-xs ${
            value === m ? 'bg-selected text-text' : 'text-muted hover:bg-surface-hover'
          }`}
        >
          {m < 60 ? `${m}m` : `${m / 60}h`}
        </button>
      ))}
      <input
        type="number"
        min={0}
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        placeholder="min"
        aria-label="Estimated duration in minutes"
        className="h-7 w-16 rounded bg-canvas px-2 text-xs text-text placeholder:text-faint focus:outline-none"
      />
      {value != null && !disabled && (
        <button onClick={() => onChange(null)} className="text-xs text-faint hover:text-overdue">
          Clear
        </button>
      )}
    </div>
  );
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

/**
 * Label for the date button. Shows a RANGE when the task has a start date, so a
 * multi-day project task reads as "12 Jan → 16 Jan" instead of collapsing to its
 * due date and hiding the fact that it spans time at all.
 */
function dueLabel(dueAt: string | null, startAt: string | null = null): string {
  if (!dueAt && !startAt) return 'Set date';
  const fmt = (iso: string): string => {
    const d = new Date(iso);
    const day = format(d, 'd MMM');
    const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
    return hasTime ? `${day} ${format(d, 'HH:mm')}` : day;
  };
  if (startAt && dueAt) return `${fmt(startAt)} → ${fmt(dueAt)}`;
  return fmt((dueAt ?? startAt) as string);
}

export function BoardTaskPanel({
  projectId,
  taskId,
  members,
  perm,
  currentUserId,
  onClose,
  onOpenTask,
  fullScreen = false,
}: {
  projectId: string;
  taskId: string;
  members: ProjectMember[];
  perm: ProjectPermCtx;
  currentUserId: string | undefined;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  /**
   * Phone/tablet (plan Task 3.1): drop the fixed side-column width/border so the
   * panel fills the `FullScreenDetail` container. Desktop leaves it unset.
   */
  fullScreen?: boolean;
}) {
  const { data: task, isLoading } = useProjectTask(projectId, taskId);
  const { data: comments } = useComments(taskId);
  const { data: parentTask } = useProjectTask(projectId, task?.parentTaskId ?? null);
  const { data: labels } = useProjectLabels(projectId);
  const update = useUpdateProjectTask(projectId);
  const assign = useAssignProjectTask(projectId);
  const setAssignees = useSetProjectTaskAssignees(projectId);
  const createComment = useCreateComment(taskId);
  const createTask = useCreateProjectTask(projectId);

  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);

  // Sync local editable fields when the task (re)loads.
  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDesc(task.descriptionMd ?? '');
    }
    setDatePickerOpen(false);
  }, [task?.id, task?.title, task?.descriptionMd]);

  const taskCtx: TaskPermCtx | null = task
    ? {
        role: perm.role,
        isLead: perm.isLead,
        isMember: perm.isMember,
        isAssignee: currentUserId != null && task.assigneeIds.includes(currentUserId),
        isCreator: currentUserId != null && task.createdBy === currentUserId,
      }
    : null;
  const mayEdit = taskCtx ? canEditTask(taskCtx) : false;
  const mayAssign = canAssign(perm);
  const mayComment = canComment(perm);

  const commitTitle = () => {
    const t = title.trim();
    if (task && t && t !== task.title) update.mutate({ taskId, patch: { title: t } });
    else if (task) setTitle(task.title);
  };
  const commitDesc = () => {
    if (task && desc !== (task.descriptionMd ?? '')) {
      update.mutate({ taskId, patch: { descriptionMd: desc === '' ? null : desc } });
    }
  };

  return (
    <aside
      className={
        fullScreen
          ? 'flex h-full w-full flex-col bg-surface'
          : 'flex h-full w-[380px] shrink-0 animate-[slidein_.15s_ease-out] flex-col border-l border-border bg-surface'
      }
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
        <span className="text-xs text-muted">Task</span>
        <div className="flex items-center gap-3 text-muted">
          <CopyLinkButton taskId={taskId} className="text-muted hover:text-text" />
          <button aria-label="Close panel" onClick={onClose} className="hover:text-text">
            <X size={16} />
          </button>
        </div>
      </div>

      {isLoading || !task ? (
        <div className="flex flex-1 items-center justify-center text-sm text-faint">
          {isLoading ? 'Loading…' : 'Task not found'}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {/* Title + description */}
          <div className="px-5 py-4">
            {task.parentTaskId && parentTask && (
              <button
                onClick={() => onOpenTask(parentTask.id)}
                className="mb-2 flex max-w-full items-center gap-1 truncate text-xs text-muted hover:text-accent"
                title={parentTask.title}
              >
                <CornerDownRight size={12} className="shrink-0 rotate-180" />
                <span className="truncate">{parentTask.title}</span>
              </button>
            )}
            <textarea
              value={title}
              disabled={!mayEdit}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.target as HTMLTextAreaElement).blur();
                }
              }}
              rows={1}
              className="w-full resize-none rounded bg-transparent text-[15px] font-medium text-text outline-none focus:bg-canvas focus:px-2 focus:py-1 disabled:cursor-default"
            />
            <textarea
              value={desc}
              disabled={!mayEdit}
              onChange={(e) => setDesc(e.target.value)}
              onBlur={commitDesc}
              placeholder={mayEdit ? 'Add a description…' : 'No description'}
              className="mt-2 min-h-16 w-full resize-y rounded bg-transparent text-sm text-muted outline-none placeholder:text-faint focus:bg-canvas focus:px-2 focus:py-1 disabled:cursor-default"
            />
          </div>

          {/* Fields */}
          <div className="border-t border-border py-1">
            <Row label="Status">
              <select
                value={task.status}
                disabled={!mayEdit}
                onChange={(e) =>
                  update.mutate({ taskId, patch: { status: e.target.value as ProjectTaskStatus } })
                }
                className="rounded border border-border bg-canvas px-2 py-1 text-sm text-text outline-none focus:border-accent disabled:opacity-60"
              >
                {STATUS_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </Row>
            {/* Shared project label (epic-style). Setting one is a task edit, so
                it follows mayEdit — managing the label SET needs a manage right. */}
            <Row label="Label">
              <div className="flex min-w-0 items-center gap-2">
                <select
                  aria-label="Project label"
                  value={task.projectLabelId ?? ''}
                  disabled={!mayEdit}
                  onChange={(e) =>
                    update.mutate({
                      taskId,
                      patch: { projectLabelId: e.target.value === '' ? null : e.target.value },
                    })
                  }
                  className="min-w-0 max-w-full rounded border border-border bg-canvas px-2 py-1 text-sm text-text outline-none focus:border-accent disabled:opacity-60"
                >
                  <option value="">None</option>
                  {(labels ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                {task.projectLabelId != null &&
                  (() => {
                    const current = (labels ?? []).find((l) => l.id === task.projectLabelId);
                    return current ? <LabelDot color={labelColorOf(current)} size={10} /> : null;
                  })()}
              </div>
            </Row>
            <Row label="Assignees">
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted">
                  {task.assigneeIds.length === 0
                    ? 'Unassigned'
                    : task.assigneeIds
                        .map((id) => {
                          const m = members.find((mm) => mm.userId === id);
                          return m ? memberLabel(m) : 'Assigned';
                        })
                        .join(', ')}
                </span>
                <AssigneePicker
                  members={members}
                  assigneeIds={task.assigneeIds}
                  primaryAssigneeId={task.assigneeId}
                  disabled={!mayAssign}
                  onToggle={(userId) => {
                    const next = task.assigneeIds.includes(userId)
                      ? task.assigneeIds.filter((id) => id !== userId)
                      : [...task.assigneeIds, userId];
                    setAssignees.mutate({ taskId, assigneeIds: next });
                  }}
                  onMakePrimary={(userId) => assign.mutate({ taskId, assigneeId: userId })}
                  size={22}
                />
              </div>
            </Row>
            <Row label="Due date">
              <span className="relative inline-flex items-center text-sm">
                <button
                  onClick={() => setDatePickerOpen((o) => !o)}
                  disabled={!mayEdit}
                  aria-label="Due date"
                  className={`flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-surface-hover disabled:cursor-default disabled:hover:bg-transparent ${
                    task.dueAt ? 'text-accent' : 'text-muted'
                  }`}
                >
                  <CalendarIcon size={13} className="shrink-0" />
                  {dueLabel(task.dueAt, task.startAt)}
                </button>
                {datePickerOpen && mayEdit && (
                  <DatePickerPopover
                    value={{
                      dueAt: task.dueAt ?? undefined,
                      startAt: task.startAt ?? undefined,
                      isAllDay: false,
                    }}
                    onApply={(p) =>
                      update.mutate({
                        taskId,
                        patch: {
                          dueAt: p.dueAt,
                          ...(p.startAt !== undefined ? { startAt: p.startAt } : {}),
                        },
                      })
                    }
                    onClose={() => setDatePickerOpen(false)}
                  />
                )}
              </span>
            </Row>
            <Row label="Points">
              <PointsEditor
                value={task.estimatePoints}
                disabled={!mayEdit}
                onChange={(points) => update.mutate({ taskId, patch: { estimatePoints: points } })}
              />
            </Row>
            <Row label="Priority">
              <div className="flex flex-wrap items-center gap-1.5">
                {PRIORITIES.map((p) => (
                  <button
                    key={p.value}
                    onClick={() => update.mutate({ taskId, patch: { priority: p.value } })}
                    disabled={!mayEdit}
                    title={p.label}
                    className={`flex items-center gap-1.5 rounded px-2 py-1 text-xs ${
                      task.priority === p.value
                        ? 'bg-selected text-text'
                        : 'text-muted hover:bg-surface-hover'
                    } disabled:cursor-default`}
                  >
                    <Flag size={13} className={FLAG[p.value]} />
                    {p.label}
                  </button>
                ))}
              </div>
            </Row>
          </div>

          {/* Estimated duration */}
          <Section icon={<Clock size={13} />} label="Estimated duration">
            <DurationEditor
              value={task.durationMinutes}
              disabled={!mayEdit}
              onChange={(m) => update.mutate({ taskId, patch: { durationMinutes: m } })}
            />
          </Section>

          {/* Subtasks (single level — each subtask is a full task) */}
          <Section icon={<ListTree size={13} />} label="Subtasks">
            <SubtaskSection
              subtasks={task.subtasks ?? []}
              canEdit={mayEdit}
              onCreate={(subtaskTitle) => createTask.mutate({ title: subtaskTitle, parentTaskId: task.id })}
              onToggleDone={(id, done) =>
                update.mutate({ taskId: id, patch: { status: done ? 'done' : 'open' } })
              }
              onOpenTask={(id) => onOpenTask(id)}
            />
          </Section>

          {/* Comments */}
          <div className="border-t border-border px-5 py-4">
            <h3 className="mb-3 text-xs font-medium text-muted">
              Comments {comments && comments.length > 0 ? `(${comments.length})` : ''}
            </h3>
            <div className="mb-3 flex flex-col gap-3">
              {(comments ?? []).length === 0 && (
                <p className="text-xs text-faint">No comments yet.</p>
              )}
              {(comments ?? []).map((c) => (
                <div key={c.id} className="text-sm">
                  <div className="mb-0.5 flex items-baseline gap-2">
                    <span className="font-medium text-text">
                      {c.authorName ?? c.authorEmail ?? 'Someone'}
                    </span>
                    <span className="text-xs text-faint">{timeAgo(c.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-muted">{c.bodyMd}</p>
                </div>
              ))}
            </div>
            <CommentComposer
              members={members}
              disabled={!mayComment}
              pending={createComment.isPending}
              onSubmit={(bodyMd) => {
                setCommentError(null);
                createComment.mutate(bodyMd, {
                  onError: (err) =>
                    setCommentError(
                      err instanceof ApiError ? err.message : 'Could not post comment',
                    ),
                });
              }}
            />
            {commentError && <p className="mt-1 text-xs text-danger">{commentError}</p>}
          </div>
        </div>
      )}
    </aside>
  );
}
