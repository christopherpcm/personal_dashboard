import { Check } from 'lucide-react';

import { useToggleComplete } from '../../data/hooks';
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

export function TaskRow({ task, lists }: { task: Task; lists: List[] }) {
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const selectTask = useUiStore((s) => s.selectTask);
  const toggle = useToggleComplete();

  const done = task.status === 'done' || task.status === 'wontdo';
  const selected = selectedTaskId === task.id;
  const listName = task.listId ? (lists.find((l) => l.id === task.listId)?.name ?? '') : '';

  return (
    <div
      onClick={() => selectTask(task.id)}
      className={`group flex h-10 cursor-pointer items-center gap-3 rounded px-2.5 ${
        selected ? 'bg-selected' : 'hover:bg-surface-hover'
      }`}
    >
      {/* circular checkbox, priority-colored ring */}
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

      <span
        className={`min-w-0 flex-1 truncate text-[14px] ${
          done ? 'text-faint line-through decoration-[#5C5C5C]' : 'text-text'
        }`}
      >
        {task.title}
      </span>

      <span className="flex shrink-0 items-center gap-2 text-xs">
        {listName && <span className={done ? 'text-faint' : 'text-muted'}>{listName}</span>}
        {task.dueAt && <span className={dueClass(task)}>{formatDue(task.dueAt)}</span>}
      </span>
    </div>
  );
}
