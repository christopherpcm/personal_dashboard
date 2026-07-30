import { useSortable } from '@dnd-kit/sortable';
import { Check, ChevronDown, ChevronRight, CornerDownRight, ListTree, RotateCcw } from 'lucide-react';

import { useRestoreTask, useToggleComplete } from '../../data/hooks';
import type { List, Project, Task } from '../../data/types';
import { useListUx } from '../../features/listux/ListUxContext';
import { useTaskActions } from '../../features/listux/useTaskActions';
import { dueKind, formatDue } from '../../lib/dates';
import { useUiStore } from '../../store/uiStore';

const RING: Record<Task['priority'], string> = {
  high: 'border-p-high',
  med: 'border-p-med',
  low: 'border-p-low',
  none: 'border-[#4A4A4A]',
};

/** Subtle color tint for the project-origin chip (falls back for non-hex). */
function projectChipStyle(color: string): { background: string; color: string } {
  const isHex6 = /^#[0-9a-f]{6}$/i.test(color);
  return { background: isHex6 ? `${color}1f` : 'var(--accent-soft)', color };
}

function dueClass(task: Task): string {
  if (!task.dueAt) return 'text-faint';
  if (task.status === 'done' || task.status === 'wontdo') return 'text-faint';
  switch (dueKind(task.dueAt, undefined, task.isAllDay)) {
    case 'overdue':
      return 'text-overdue';
    case 'today':
      return 'text-accent';
    default:
      return 'text-muted';
  }
}

export function TaskRow({
  task,
  lists,
  projects,
  viewId,
  sortable = false,
  trashMode = false,
  depth = 0,
  expanded = false,
  onToggleExpand,
  parentTitle = null,
}: {
  task: Task;
  lists: List[];
  /** For project tasks, the origin chip (color + key) replaces the list-name meta. */
  projects: Project[];
  /** Owning view id — keys the highlight / multi-select state. */
  viewId: string;
  /** Row participates in the group's drag-to-reorder. */
  sortable?: boolean;
  /** Trash view: restore instead of complete. */
  trashMode?: boolean;
  /** Indent depth (child rows render at depth 1). */
  depth?: number;
  /** Whether this parent's subtasks are currently revealed. */
  expanded?: boolean;
  /** Toggles the parent's subtask reveal; absent = no caret. */
  onToggleExpand?: () => void;
  /** For a standalone child row, the parent's title (renders a "↳ parent" tag). */
  parentTitle?: string | null;
}) {
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const selectTask = useUiStore((s) => s.selectTask);
  const hideDetails = useUiStore((s) => s.hideDetails);
  const toggleSelected = useUiStore((s) => s.toggleSelected);
  const multiSelected = useUiStore((s) => !!s.selectionByView[viewId]?.includes(task.id));
  const selectionCount = useUiStore((s) => s.selectionByView[viewId]?.length ?? 0);
  const highlighted = useUiStore((s) => s.highlightByView[viewId] === task.id);
  const toggle = useToggleComplete();
  const restore = useRestoreTask();
  const actions = useTaskActions();
  const listux = useListUx();

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !sortable,
  });

  const done = task.status === 'done' || task.status === 'wontdo';
  const subtaskCount = task.subtaskCount ?? 0;
  const subtaskDoneCount = task.subtaskDoneCount ?? 0;
  const showCaret = subtaskCount > 0 && !!onToggleExpand;
  const detailOpen = selectedTaskId === task.id;
  const selectionMode = !!listux?.active && selectionCount > 0;
  const listName = task.listId ? (lists.find((l) => l.id === task.listId)?.name ?? '') : '';
  const project = task.projectId ? projects.find((p) => p.id === task.projectId) : undefined;

  const bg = multiSelected
    ? 'bg-selected'
    : detailOpen
      ? 'bg-selected'
      : 'hover:bg-surface-hover';
  const ring = highlighted ? 'ring-2 ring-inset ring-accent' : '';

  return (
    <div
      ref={setNodeRef}
      data-task-row={task.id}
      style={{
        transform: transform
          ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
        marginLeft: depth ? depth * 16 : undefined,
      }}
      {...attributes}
      {...listeners}
      onClick={(e) => (listux?.active ? listux.onRowClick(e, task.id) : selectTask(task.id))}
      className={`group flex h-10 cursor-pointer items-center gap-3 rounded px-2.5 ${bg} ${ring} ${
        isDragging ? 'z-10 opacity-70' : ''
      }`}
    >
      {/* leading control: multi-select checkbox in selection mode, else complete */}
      {!trashMode &&
        (selectionMode ? (
          <button
            aria-label={multiSelected ? 'Deselect task' : 'Select task'}
            aria-pressed={multiSelected}
            onClick={(e) => {
              e.stopPropagation();
              toggleSelected(viewId, task.id);
            }}
            className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] transition-colors ${
              multiSelected ? 'border-accent bg-accent text-white' : 'border-muted'
            }`}
          >
            {multiSelected && <Check size={12} strokeWidth={3} />}
          </button>
        ) : (
          <button
            aria-label={done ? 'Reopen task' : 'Complete task'}
            onClick={(e) => {
              e.stopPropagation();
              // Completing shows an undo toast (§1); reopening is a plain toggle.
              if (done) toggle.mutate({ id: task.id, done: false });
              else void actions.completeTasks([task]);
            }}
            className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors ${
              done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : RING[task.priority]
            }`}
          >
            {done && <Check size={12} strokeWidth={3} className="text-[#8A8A8A]" />}
          </button>
        ))}

      {/* caret reveals the parent's embedded subtasks (list + backlog responses embed them) */}
      {showCaret && (
        <button
          aria-label={expanded ? 'Collapse subtasks' : 'Expand subtasks'}
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand?.();
          }}
          className="flex h-4 w-4 shrink-0 items-center justify-center text-muted hover:text-text"
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      )}

      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`min-w-0 truncate text-[14px] ${
              done || trashMode ? 'text-faint' : 'text-text'
            } ${done ? 'line-through decoration-[#5C5C5C]' : ''}`}
          >
            {task.title}
          </span>
          {subtaskCount > 0 && (
            <span
              title={`${subtaskDoneCount}/${subtaskCount} subtasks`}
              className="flex shrink-0 items-center gap-0.5 rounded-sm bg-surface-hover px-1 text-[11px] text-muted"
            >
              <ListTree size={11} />
              {subtaskDoneCount}/{subtaskCount}
            </span>
          )}
        </div>
        {parentTitle && (
          <span className="flex min-w-0 items-center gap-0.5 truncate text-[11px] text-faint">
            <CornerDownRight size={10} className="shrink-0" />
            {parentTitle}
          </span>
        )}
      </div>

      <span className="flex shrink-0 items-center gap-2 text-xs">
        {/* "Hide Details" (view menu §10.4) suppresses the row meta. Project
            tasks show a colored origin chip (key + color) in place of a list name. */}
        {!hideDetails &&
          (project ? (
            <span
              title={project.name}
              style={projectChipStyle(project.color)}
              className={`flex items-center gap-1 rounded-sm px-1.5 py-[1px] text-[11px] font-medium ${
                done ? 'opacity-60' : ''
              }`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: project.color }}
              />
              {project.key}
            </span>
          ) : (
            listName && <span className={done ? 'text-faint' : 'text-muted'}>{listName}</span>
          ))}
        {!hideDetails && task.dueAt && (
          <span className={dueClass(task)}>{formatDue(task.dueAt, undefined, task.isAllDay)}</span>
        )}
        {trashMode && (
          <button
            aria-label="Restore task"
            onClick={(e) => {
              e.stopPropagation();
              restore.mutate(task.id);
            }}
            className="flex items-center gap-1 text-accent hover:text-accent-hover"
          >
            <RotateCcw size={12} /> Restore
          </button>
        )}
      </span>
    </div>
  );
}
