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
  CheckSquare,
  Clock,
  CornerDownRight,
  Flag,
  ListTree,
  Plus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

import { ApiError } from '../../../lib/api/client';
import { DatePickerPopover } from '../../views/DatePickerPopover';
import { CopyLinkButton } from '../../tasklinks/CopyLinkButton';
import {
  useAssignProjectTask,
  useComments,
  useCreateComment,
  useProjectChecklistMutations,
  useProjectSubtaskMutations,
  useProjectTask,
  useUpdateProjectTask,
} from '../hooks';
import type { ProjectPermCtx, TaskPermCtx } from '../permissions';
import { canAssign, canComment, canEditTask } from '../permissions';
import type {
  ProjectMember,
  ProjectSubtask,
  ProjectTaskPriority,
  ProjectTaskStatus,
} from '../types';
import { STATUS_LABELS, memberLabel } from '../types';
import { AssigneePicker } from './AssigneePicker';
import { CommentComposer } from './CommentComposer';
import { PointsEditor } from './PointsEditor';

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
const MAX_SUBTASK_DEPTH = 5;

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

/** Small borderless input that commits on Enter/blur. */
function InlineAdd({
  placeholder,
  onSubmit,
  indent = 0,
}: {
  placeholder: string;
  onSubmit: (value: string) => void;
  indent?: number;
}) {
  const [value, setValue] = useState('');
  const commit = () => {
    const v = value.trim();
    if (!v) return;
    onSubmit(v);
    setValue('');
  };
  return (
    <div className="flex items-center gap-2" style={{ paddingLeft: indent }}>
      <Plus size={13} className="shrink-0 text-faint" />
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          if (e.key === 'Enter') commit();
        }}
        onBlur={commit}
        placeholder={placeholder}
        className="h-7 min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-faint focus:outline-none"
      />
    </div>
  );
}

/** Round toggle used by subtasks/checklist rows. */
function DoneDot({ done, disabled, onToggle }: { done: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      aria-label={done ? 'Mark not done' : 'Mark done'}
      disabled={disabled}
      onClick={onToggle}
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
        done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : 'border-[#4A4A4A] hover:border-accent'
      } ${disabled ? 'cursor-default' : ''}`}
    >
      {done && <Check size={10} className="text-[#8A8A8A]" />}
    </button>
  );
}

/** Editable row text: commits a rename on blur/Enter. */
function EditableText({
  value,
  dimmed,
  disabled,
  onCommit,
}: {
  value: string;
  dimmed: boolean;
  disabled?: boolean;
  onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = draft.trim();
    if (v && v !== value) onCommit(v);
    else setDraft(value);
  };
  return (
    <input
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
      className={`h-6 min-w-0 flex-1 bg-transparent text-sm focus:outline-none disabled:cursor-default ${
        dimmed ? 'text-faint line-through' : 'text-text'
      }`}
    />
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

interface SubtaskNode extends ProjectSubtask {
  children: SubtaskNode[];
  depth: number;
}

function buildSubtaskTree(subtasks: ProjectSubtask[]): SubtaskNode[] {
  const nodes = new Map<string, SubtaskNode>();
  for (const s of subtasks) nodes.set(s.id, { ...s, children: [], depth: 0 });
  const roots: SubtaskNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentSubtaskId ? nodes.get(node.parentSubtaskId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const flagDepth = (list: SubtaskNode[], depth: number) => {
    for (const n of list) {
      n.depth = depth;
      n.children.sort((a, b) => a.sortOrder - b.sortOrder);
      flagDepth(n.children, depth + 1);
    }
  };
  roots.sort((a, b) => a.sortOrder - b.sortOrder);
  flagDepth(roots, 0);
  return roots;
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

function dueLabel(dueAt: string | null): string {
  if (!dueAt) return 'Set date';
  const d = new Date(dueAt);
  const day = format(d, 'd MMM');
  const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
  return hasTime ? `${day} ${format(d, 'HH:mm')}` : day;
}

export function BoardTaskPanel({
  projectId,
  taskId,
  members,
  perm,
  currentUserId,
  onClose,
}: {
  projectId: string;
  taskId: string;
  members: ProjectMember[];
  perm: ProjectPermCtx;
  currentUserId: string | undefined;
  onClose: () => void;
}) {
  const { data: task, isLoading } = useProjectTask(projectId, taskId);
  const { data: comments } = useComments(taskId);
  const update = useUpdateProjectTask(projectId);
  const assign = useAssignProjectTask(projectId);
  const createComment = useCreateComment(taskId);
  const subtaskOps = useProjectSubtaskMutations(projectId, taskId);
  const checklistOps = useProjectChecklistMutations(projectId, taskId);

  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [addingSubtaskUnder, setAddingSubtaskUnder] = useState<string | null>(null);

  // Sync local editable fields when the task (re)loads.
  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDesc(task.descriptionMd ?? '');
    }
    setDatePickerOpen(false);
    setAddingSubtaskUnder(null);
  }, [task?.id, task?.title, task?.descriptionMd]);

  const subtaskTree = useMemo(() => buildSubtaskTree(task?.subtasks ?? []), [task?.subtasks]);

  const taskCtx: TaskPermCtx | null = task
    ? {
        role: perm.role,
        isLead: perm.isLead,
        isMember: perm.isMember,
        isAssignee: currentUserId != null && task.assigneeId === currentUserId,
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

  const renderSubtaskNode = (node: SubtaskNode): ReactNode => (
    <li key={node.id}>
      <div className="group/subtask flex items-center gap-2.5" style={{ paddingLeft: node.depth * 16 }}>
        <DoneDot
          done={node.isDone}
          disabled={!mayEdit}
          onToggle={() =>
            subtaskOps.update.mutate({ subtaskId: node.id, patch: { isDone: !node.isDone } })
          }
        />
        <EditableText
          value={node.title}
          dimmed={node.isDone}
          disabled={!mayEdit}
          onCommit={(title) => subtaskOps.update.mutate({ subtaskId: node.id, patch: { title } })}
        />
        {mayEdit && (
          <span className="flex items-center gap-1.5 opacity-0 transition-opacity group-hover/subtask:opacity-100">
            {node.depth < MAX_SUBTASK_DEPTH - 1 && (
              <button
                aria-label="Add nested subtask"
                title="Add nested subtask"
                onClick={() => setAddingSubtaskUnder(node.id)}
                className="text-faint hover:text-accent"
              >
                <CornerDownRight size={13} />
              </button>
            )}
            <button
              aria-label="Delete subtask"
              onClick={() => subtaskOps.remove.mutate(node.id)}
              className="text-faint hover:text-overdue"
            >
              <X size={13} />
            </button>
          </span>
        )}
      </div>
      {addingSubtaskUnder === node.id && mayEdit && (
        <InlineAdd
          placeholder="Nested subtask…"
          indent={(node.depth + 1) * 16}
          onSubmit={(title) => {
            subtaskOps.create.mutate({ title, parentSubtaskId: node.id });
            setAddingSubtaskUnder(null);
          }}
        />
      )}
      {node.children.length > 0 && (
        <ul className="flex flex-col gap-1.5 pt-1.5">{node.children.map(renderSubtaskNode)}</ul>
      )}
    </li>
  );

  return (
    <aside className="flex h-full w-[380px] shrink-0 animate-[slidein_.15s_ease-out] flex-col border-l border-border bg-surface">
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
            <Row label="Assignee">
              <div className="flex items-center gap-2">
                <AssigneePicker
                  members={members}
                  assigneeId={task.assigneeId}
                  disabled={!mayAssign}
                  onChange={(id) => assign.mutate({ taskId, assigneeId: id })}
                  size={22}
                />
                <span className="text-sm text-muted">
                  {task.assigneeId
                    ? (members.find((m) => m.userId === task.assigneeId)
                        ? memberLabel(members.find((m) => m.userId === task.assigneeId)!)
                        : 'Assigned')
                    : 'Unassigned'}
                </span>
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
                  {dueLabel(task.dueAt)}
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

          {/* Subtasks (nested to 5 levels) */}
          <Section icon={<ListTree size={13} />} label="Subtasks">
            {subtaskTree.length > 0 && (
              <ul className="mb-1.5 flex flex-col gap-1.5">{subtaskTree.map(renderSubtaskNode)}</ul>
            )}
            {mayEdit && (
              <InlineAdd
                placeholder="Add subtask"
                onSubmit={(title) => subtaskOps.create.mutate({ title })}
              />
            )}
            {!mayEdit && subtaskTree.length === 0 && (
              <p className="text-xs text-faint">No subtasks.</p>
            )}
          </Section>

          {/* Checklist */}
          <Section icon={<CheckSquare size={13} />} label="Checklist">
            {(task.checklist ?? []).length > 0 && (
              <ul className="mb-1.5 flex flex-col gap-1.5">
                {(task.checklist ?? []).map((c) => (
                  <li key={c.id} className="group/check flex items-center gap-2.5">
                    <DoneDot
                      done={c.isDone}
                      disabled={!mayEdit}
                      onToggle={() =>
                        checklistOps.update.mutate({ itemId: c.id, patch: { isDone: !c.isDone } })
                      }
                    />
                    <EditableText
                      value={c.text}
                      dimmed={c.isDone}
                      disabled={!mayEdit}
                      onCommit={(text) => checklistOps.update.mutate({ itemId: c.id, patch: { text } })}
                    />
                    {mayEdit && (
                      <button
                        aria-label="Delete checklist item"
                        onClick={() => checklistOps.remove.mutate(c.id)}
                        className="text-faint opacity-0 transition-opacity hover:text-overdue group-hover/check:opacity-100"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {mayEdit && (
              <InlineAdd
                placeholder="Add checklist item"
                onSubmit={(text) => checklistOps.create.mutate(text)}
              />
            )}
            {!mayEdit && (task.checklist ?? []).length === 0 && (
              <p className="text-xs text-faint">No checklist items.</p>
            )}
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
