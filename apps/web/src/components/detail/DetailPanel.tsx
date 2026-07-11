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
  RotateCcw,
  Tag as TagIcon,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

import {
  useCreateChecklistItem,
  useCreateSubtask,
  useCreateTag,
  useDeleteChecklistItem,
  useDeleteSubtask,
  useDeleteTask,
  useLists,
  useRestoreTask,
  useTags,
  useTask,
  useToggleComplete,
  useUpdateChecklistItem,
  useUpdateSubtask,
  useUpdateTask,
  useWontdoTask,
} from '../../data/hooks';
import type { Priority, Subtask, Task } from '../../data/types';
import { ReminderRows } from '../../features/notifications/ReminderRows';
import { CopyLinkButton } from '../../features/tasklinks/CopyLinkButton';
import { SaveTemplateButton } from '../../features/templates/SaveTemplateButton';
import { formatFocusDuration, useTimeSpent } from '../../features/timespent/useTimeSpent';
import { DatePickerPopover } from '../../features/views/DatePickerPopover';
import { useUiStore } from '../../store/uiStore';
import { Watermark } from '../main/Watermark';

const FLAG: Record<Priority, string> = {
  high: 'text-p-high',
  med: 'text-p-med',
  low: 'text-p-low',
  none: 'text-muted',
};

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'med', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' },
];

function Section({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children?: ReactNode;
}) {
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

const DURATION_CHIPS = [15, 30, 60, 120];

/** Estimated-duration control: quick chips + a free-entry minutes input. */
function DurationEditor({
  value,
  disabled,
  onChange,
}: {
  value?: number;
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

/** Round toggle used by subtasks/checklist rows. */
function DoneDot({ done, onToggle }: { done: boolean; onToggle: () => void }) {
  return (
    <button
      aria-label={done ? 'Mark not done' : 'Mark done'}
      onClick={onToggle}
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
        done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : 'border-[#4A4A4A] hover:border-accent'
      }`}
    >
      {done && <Check size={10} className="text-[#8A8A8A]" />}
    </button>
  );
}

/** Editable row text: commits a rename on blur/Enter. */
function EditableText({
  value,
  dimmed,
  onCommit,
}: {
  value: string;
  dimmed: boolean;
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
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
      className={`h-6 min-w-0 flex-1 bg-transparent text-sm focus:outline-none ${
        dimmed ? 'text-faint line-through' : 'text-text'
      }`}
    />
  );
}

interface SubtaskNode extends Subtask {
  children: SubtaskNode[];
  depth: number;
}

function buildSubtaskTree(subtasks: Subtask[]): SubtaskNode[] {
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

const MAX_SUBTASK_DEPTH = 5;

/** TickTick-style label on the header date button: "4 May" / "4 May 14:00". */
function dueLabel(task: Task): string {
  if (!task.dueAt) return 'Due date';
  const due = new Date(task.dueAt);
  const day = format(due, 'd MMM');
  return task.isAllDay ? day : `${day} ${format(due, 'HH:mm')}`;
}

/**
 * Zone 4 — right detail panel (plan.md §6.1 detail pane): editable title and
 * description, priority picker, §10.4 date-picker popover, nested subtasks,
 * checklist, tag assignment, status transitions, trash/restore.
 */
export function DetailPanel() {
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const selectTask = useUiStore((s) => s.selectTask);
  const { data: task } = useTask(selectedTaskId);
  const { data: lists } = useLists();
  const { data: allTags } = useTags();
  const { data: timeSpent } = useTimeSpent(selectedTaskId);

  const toggle = useToggleComplete();
  const update = useUpdateTask();
  const wontdo = useWontdoTask();
  const trash = useDeleteTask();
  const restore = useRestoreTask();
  const createSubtask = useCreateSubtask();
  const updateSubtask = useUpdateSubtask();
  const deleteSubtask = useDeleteSubtask();
  const createChecklistItem = useCreateChecklistItem();
  const updateChecklistItem = useUpdateChecklistItem();
  const deleteChecklistItem = useDeleteChecklistItem();
  const createTag = useCreateTag();

  // Local drafts so typing does not fire a PATCH per keystroke.
  const [titleDraft, setTitleDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [addingSubtaskUnder, setAddingSubtaskUnder] = useState<string | null>(null);
  useEffect(() => {
    setTitleDraft(task?.title ?? '');
    setDescDraft(task?.descriptionMd ?? '');
    setAddingSubtaskUnder(null);
    setDatePickerOpen(false);
  }, [task?.id, task?.title, task?.descriptionMd]);

  const subtaskTree = useMemo(() => buildSubtaskTree(task?.subtasks ?? []), [task?.subtasks]);

  if (!selectedTaskId || !task) {
    return (
      <aside className="hidden h-full w-[34%] min-w-[320px] max-w-[460px] shrink-0 items-center justify-center border-l border-border bg-canvas lg:flex">
        <Watermark />
      </aside>
    );
  }

  const done = task.status === 'done' || task.status === 'wontdo';
  const trashed = !!task.deletedAt;
  const listName = task.listId ? (lists?.find((l) => l.id === task.listId)?.name ?? '') : 'Project';
  const patch = (p: Parameters<typeof update.mutate>[0]['patch']) =>
    update.mutate({ id: task.id, patch: p });

  const commitTitle = () => {
    const v = titleDraft.trim();
    if (v && v !== task.title) patch({ title: v });
    else setTitleDraft(task.title);
  };
  const commitDescription = () => {
    if (descDraft !== task.descriptionMd) patch({ descriptionMd: descDraft || null });
  };


  const toggleTag = (tagId: string) => {
    const next = task.tagIds.includes(tagId)
      ? task.tagIds.filter((id) => id !== tagId)
      : [...task.tagIds, tagId];
    patch({ tagIds: next });
  };

  const renderSubtaskNode = (node: SubtaskNode): ReactNode => (
    <li key={node.id}>
      <div
        className="group/subtask flex items-center gap-2.5"
        style={{ paddingLeft: node.depth * 16 }}
      >
        <DoneDot
          done={node.isDone}
          onToggle={() =>
            updateSubtask.mutate({
              taskId: task.id,
              subtaskId: node.id,
              patch: { isDone: !node.isDone },
            })
          }
        />
        <EditableText
          value={node.title}
          dimmed={node.isDone}
          onCommit={(title) =>
            updateSubtask.mutate({ taskId: task.id, subtaskId: node.id, patch: { title } })
          }
        />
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
            onClick={() => deleteSubtask.mutate({ taskId: task.id, subtaskId: node.id })}
            className="text-faint hover:text-overdue"
          >
            <X size={13} />
          </button>
        </span>
      </div>
      {addingSubtaskUnder === node.id && (
        <InlineAdd
          placeholder="Nested subtask…"
          indent={(node.depth + 1) * 16}
          onSubmit={(title) => {
            createSubtask.mutate({ taskId: task.id, title, parentSubtaskId: node.id });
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
    <aside className="flex h-full w-[34%] min-w-[320px] max-w-[460px] shrink-0 animate-[slidein_.15s_ease-out] flex-col border-l border-border bg-surface">
      {/* header: checkbox + date + actions */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
        <button
          aria-label={done ? 'Reopen task' : 'Complete task'}
          onClick={() => toggle.mutate({ id: task.id, done: !done })}
          disabled={trashed}
          className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border-[1.5px] ${
            done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : 'border-[#4A4A4A] hover:border-accent'
          } ${trashed ? 'opacity-40' : ''}`}
        >
          {done && <Check size={12} strokeWidth={3} className="text-[#8A8A8A]" />}
        </button>

        {/* §10.4 date-picker popover (Date | Duration, quick-row, Time/Repeat) */}
        <span className="relative flex items-center gap-1.5 text-xs">
          <button
            onClick={() => setDatePickerOpen((o) => !o)}
            disabled={trashed}
            aria-label="Due date"
            className={`flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-surface-hover ${
              task.dueAt ? 'text-accent' : 'text-muted'
            } ${trashed ? 'opacity-40' : ''}`}
          >
            <CalendarIcon size={13} className="shrink-0" />
            {dueLabel(task)}
            {task.recurrenceRrule && <span className="text-faint">↻</span>}
          </button>
          {datePickerOpen && (
            <DatePickerPopover
              value={{
                dueAt: task.dueAt,
                startAt: task.startAt,
                isAllDay: task.isAllDay,
                recurrenceRrule: task.recurrenceRrule,
              }}
              onApply={(p) => patch(p)}
              onClose={() => setDatePickerOpen(false)}
            />
          )}
        </span>

        <div className="ml-auto flex items-center gap-3 text-muted">
          <CopyLinkButton taskId={task.id} className="text-muted hover:text-text" />
          <button
            aria-label="Close panel"
            className="hover:text-text"
            onClick={() => selectTask(null)}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {trashed && (
          <div className="flex items-center justify-between border-b border-border bg-accent-soft px-5 py-2 text-xs text-accent">
            This task is in the Trash.
            <button
              onClick={() => restore.mutate(task.id)}
              className="flex items-center gap-1 font-medium hover:underline"
            >
              <RotateCcw size={12} /> Restore
            </button>
          </div>
        )}

        {/* title + description */}
        <div className="px-5 py-4">
          <input
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            disabled={trashed}
            aria-label="Task title"
            className={`w-full bg-transparent text-[15px] font-medium focus:outline-none ${
              done ? 'text-faint line-through' : 'text-text'
            }`}
          />
          <textarea
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            onBlur={commitDescription}
            disabled={trashed}
            placeholder="Description"
            rows={3}
            aria-label="Task description"
            className="mt-2 w-full resize-y bg-transparent text-sm text-text placeholder:text-faint focus:outline-none"
          />
        </div>

        {/* priority */}
        <Section icon={<Flag size={13} />} label="Priority">
          <div className="flex items-center gap-2">
            {PRIORITIES.map((p) => (
              <button
                key={p.value}
                onClick={() => patch({ priority: p.value })}
                disabled={trashed}
                title={p.label}
                className={`flex items-center gap-1.5 rounded px-2 py-1 text-xs ${
                  task.priority === p.value
                    ? 'bg-selected text-text'
                    : 'text-muted hover:bg-surface-hover'
                }`}
              >
                <Flag size={13} className={FLAG[p.value]} />
                {p.label}
              </button>
            ))}
          </div>
        </Section>

        {/* time spent (hidden when zero) + estimated duration */}
        <Section icon={<Clock size={13} />} label="Time">
          {timeSpent && timeSpent.totalSec > 0 && (
            <p className="mb-2 text-xs text-muted">
              {formatFocusDuration(timeSpent.totalSec)} focused across {timeSpent.sessions} session
              {timeSpent.sessions === 1 ? '' : 's'}
            </p>
          )}
          <div className="mb-1.5 text-[11px] font-medium text-faint">Estimated duration</div>
          <DurationEditor
            value={task.durationMinutes}
            disabled={trashed}
            onChange={(m) => patch({ durationMinutes: m })}
          />
        </Section>

        {/* subtasks (nested to 5 levels) */}
        <Section icon={<ListTree size={13} />} label="Subtasks">
          {subtaskTree.length > 0 && (
            <ul className="mb-1.5 flex flex-col gap-1.5">{subtaskTree.map(renderSubtaskNode)}</ul>
          )}
          {!trashed && (
            <InlineAdd
              placeholder="Add subtask"
              onSubmit={(title) => createSubtask.mutate({ taskId: task.id, title })}
            />
          )}
        </Section>

        {/* checklist */}
        <Section icon={<CheckSquare size={13} />} label="Checklist">
          {task.checklist.length > 0 && (
            <ul className="mb-1.5 flex flex-col gap-1.5">
              {task.checklist.map((c) => (
                <li key={c.id} className="group/check flex items-center gap-2.5">
                  <DoneDot
                    done={c.isDone}
                    onToggle={() =>
                      updateChecklistItem.mutate({
                        taskId: task.id,
                        itemId: c.id,
                        patch: { isDone: !c.isDone },
                      })
                    }
                  />
                  <EditableText
                    value={c.text}
                    dimmed={c.isDone}
                    onCommit={(text) =>
                      updateChecklistItem.mutate({ taskId: task.id, itemId: c.id, patch: { text } })
                    }
                  />
                  <button
                    aria-label="Delete checklist item"
                    onClick={() => deleteChecklistItem.mutate({ taskId: task.id, itemId: c.id })}
                    className="text-faint opacity-0 transition-opacity hover:text-overdue group-hover/check:opacity-100"
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!trashed && (
            <InlineAdd
              placeholder="Add checklist item"
              onSubmit={(text) => createChecklistItem.mutate({ taskId: task.id, text })}
            />
          )}
        </Section>

        {/* tags */}
        <Section icon={<TagIcon size={13} />} label="Tags">
          <div className="flex flex-wrap items-center gap-1.5">
            {(allTags ?? []).map((t) => {
              const active = task.tagIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  onClick={() => toggleTag(t.id)}
                  disabled={trashed}
                  className={`rounded-full px-2.5 py-0.5 text-xs transition-colors ${
                    active
                      ? 'bg-accent-soft text-accent'
                      : 'bg-surface-hover text-muted hover:text-text'
                  }`}
                >
                  #{t.name}
                </button>
              );
            })}
          </div>
          {!trashed && (
            <div className="mt-1.5">
              <InlineAdd
                placeholder="New tag"
                onSubmit={(name) =>
                  createTag.mutate(
                    { name },
                    { onSuccess: (tag) => patch({ tagIds: [...task.tagIds, tag.id] }) },
                  )
                }
              />
            </div>
          )}
        </Section>

        <ReminderRows taskId={task.id} dueAt={task.dueAt ?? null} disabled={trashed} />

        {/* status actions */}
        <Section icon={<Check size={13} />} label="Actions">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {!trashed && !done && (
              <>
                <button
                  onClick={() => toggle.mutate({ id: task.id, done: true })}
                  className="flex items-center gap-1.5 rounded bg-surface-hover px-2.5 py-1.5 text-text hover:bg-selected"
                >
                  <Check size={13} className="text-success" /> Complete
                </button>
                <button
                  onClick={() => wontdo.mutate(task.id)}
                  className="flex items-center gap-1.5 rounded bg-surface-hover px-2.5 py-1.5 text-text hover:bg-selected"
                >
                  <XCircle size={13} className="text-muted" /> Won&apos;t Do
                </button>
              </>
            )}
            {!trashed && done && (
              <button
                onClick={() => toggle.mutate({ id: task.id, done: false })}
                className="flex items-center gap-1.5 rounded bg-surface-hover px-2.5 py-1.5 text-text hover:bg-selected"
              >
                <RotateCcw size={13} className="text-accent" /> Restart
              </button>
            )}
            {!trashed ? (
              <button
                onClick={() => {
                  trash.mutate(task.id);
                  selectTask(null);
                }}
                className="flex items-center gap-1.5 rounded bg-surface-hover px-2.5 py-1.5 text-overdue hover:bg-selected"
              >
                <Trash2 size={13} /> Delete
              </button>
            ) : (
              <button
                onClick={() => restore.mutate(task.id)}
                className="flex items-center gap-1.5 rounded bg-surface-hover px-2.5 py-1.5 text-accent hover:bg-selected"
              >
                <RotateCcw size={13} /> Restore
              </button>
            )}
            {!trashed && <SaveTemplateButton task={task} tags={allTags ?? []} />}
          </div>
        </Section>
      </div>

      {/* footer: list it lives in + status */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-border px-5 text-xs text-muted">
        <span className="min-w-0 flex-1 truncate">{listName}</span>
        {task.status === 'wontdo' && <span className="text-faint">Won&apos;t Do</span>}
        {task.recurrenceRrule && <span className="text-faint">Repeats</span>}
      </div>
    </aside>
  );
}
