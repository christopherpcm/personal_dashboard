import { useSortable } from '@dnd-kit/sortable';
import { Check, RotateCcw } from 'lucide-react';

import { useRestoreTask, useToggleComplete } from '../../data/hooks';
import type { List, Task } from '../../data/types';
import { dueKind, formatDue } from '../../lib/dates';
import { useUiStore } from '../../store/uiStore';

const RING: Record<Task['priority'], string> = {
  high: 'border-p-high',
  med: 'border-p-med',
  low: 'border-p-low',
  none: 'border-[#4A4A4A]',
};

function dueClass(task: Task): string {
  if (!task.dueAt) return 'text-faint';
  if (task.status === 'done' || task.status === 'wontdo') return 'text-faint';
  switch (dueKind(task.dueAt)) {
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
  sortable = false,
  trashMode = false,
}: {
  task: Task;
  lists: List[];
  /** Row participates in the group's drag-to-reorder. */
  sortable?: boolean;
  /** Trash view: restore instead of complete. */
  trashMode?: boolean;
}) {
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const selectTask = useUiStore((s) => s.selectTask);
  const hideDetails = useUiStore((s) => s.hideDetails);
  const toggle = useToggleComplete();
  const restore = useRestoreTask();

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !sortable,
  });

  const done = task.status === 'done' || task.status === 'wontdo';
  const selected = selectedTaskId === task.id;
  const listName = task.listId ? (lists.find((l) => l.id === task.listId)?.name ?? '') : '';

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: transform
          ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      {...attributes}
      {...listeners}
      onClick={() => selectTask(task.id)}
      className={`group flex h-10 cursor-pointer items-center gap-3 rounded px-2.5 ${
        selected ? 'bg-selected' : 'hover:bg-surface-hover'
      } ${isDragging ? 'z-10 opacity-70' : ''}`}
    >
      {/* circular checkbox, priority-colored ring */}
      {!trashMode && (
        <button
          aria-label={done ? 'Reopen task' : 'Complete task'}
          onClick={(e) => {
            e.stopPropagation();
            toggle.mutate({ id: task.id, done: !done });
          }}
          className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors ${
            done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : RING[task.priority]
          }`}
        >
          {done && <Check size={12} strokeWidth={3} className="text-[#8A8A8A]" />}
        </button>
      )}

      <span
        className={`min-w-0 flex-1 truncate text-[14px] ${
          done || trashMode ? 'text-faint' : 'text-text'
        } ${done ? 'line-through decoration-[#5C5C5C]' : ''}`}
      >
        {task.title}
      </span>

      <span className="flex shrink-0 items-center gap-2 text-xs">
        {/* "Hide Details" (view menu §10.4) suppresses the row meta */}
        {!hideDetails && listName && (
          <span className={done ? 'text-faint' : 'text-muted'}>{listName}</span>
        )}
        {!hideDetails && task.dueAt && (
          <span className={dueClass(task)}>{formatDue(task.dueAt)}</span>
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
