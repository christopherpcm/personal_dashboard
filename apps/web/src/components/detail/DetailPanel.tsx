import {
  Calendar as CalendarIcon,
  Check,
  CheckSquare,
  Ellipsis,
  Flag,
  ListTree,
  X,
} from 'lucide-react';

import { useLists, useTask, useToggleComplete, useUpdateTask } from '../../data/hooks';
import type { Task } from '../../data/types';
import { dueKind, formatDue } from '../../lib/dates';
import { useUiStore } from '../../store/uiStore';
import { Watermark } from '../main/Watermark';

const FLAG: Record<Task['priority'], string> = {
  high: 'text-p-high',
  med: 'text-p-med',
  low: 'text-p-low',
  none: 'text-muted',
};

function Section({ icon, label, children }: { icon: React.ReactNode; label: string; children?: React.ReactNode }) {
  return (
    <div className="border-t border-border px-5 py-3">
      <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

/**
 * Zone 4 — right detail panel. Always occupies the right zone: watermark when
 * nothing is selected (TickTick's empty canvas), task detail when selected.
 * Static structure this wave; editing arrives with the API in Wave 1+.
 */
export function DetailPanel() {
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const selectTask = useUiStore((s) => s.selectTask);
  const { data: task } = useTask(selectedTaskId);
  const { data: lists } = useLists();
  const toggle = useToggleComplete();
  const update = useUpdateTask();

  if (!selectedTaskId || !task) {
    return (
      <aside className="hidden h-full w-[34%] min-w-[320px] max-w-[460px] shrink-0 items-center justify-center border-l border-border bg-canvas lg:flex">
        <Watermark />
      </aside>
    );
  }

  const done = task.status === 'done' || task.status === 'wontdo';
  const listName = task.listId ? (lists?.find((l) => l.id === task.listId)?.name ?? '') : 'Project';

  return (
    <aside className="flex h-full w-[34%] min-w-[320px] max-w-[460px] shrink-0 animate-[slidein_.15s_ease-out] flex-col border-l border-border bg-surface">
      {/* header: checkbox + date + actions */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
        <button
          aria-label={done ? 'Reopen task' : 'Complete task'}
          onClick={() => toggle.mutate({ id: task.id, done: !done })}
          className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border-[1.5px] ${
            done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : 'border-[#4A4A4A]'
          }`}
        >
          {done && <Check size={12} strokeWidth={3} className="text-[#8A8A8A]" />}
        </button>
        {task.dueAt ? (
          <span
            className={`text-xs ${
              dueKind(task.dueAt) === 'overdue' && !done ? 'text-overdue' : 'text-accent'
            }`}
          >
            {formatDue(task.dueAt)}
          </span>
        ) : (
          <span className="flex items-center gap-1 text-xs text-muted">
            <CalendarIcon size={13} /> Set date
          </span>
        )}
        <div className="ml-auto flex items-center gap-3 text-muted">
          <button
            aria-label="Priority"
            className={`hover:text-text ${FLAG[task.priority]}`}
            onClick={() => {
              const order: Task['priority'][] = ['none', 'low', 'med', 'high'];
              const next = order[(order.indexOf(task.priority) + 1) % order.length] ?? 'none';
              update.mutate({ id: task.id, patch: { priority: next } });
            }}
          >
            <Flag size={15} />
          </button>
          <button aria-label="More" className="hover:text-text">
            <Ellipsis size={16} />
          </button>
          <button aria-label="Close panel" className="hover:text-text" onClick={() => selectTask(null)}>
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* title + description */}
        <div className="px-5 py-4">
          <h2
            className={`text-[15px] font-medium ${
              done ? 'text-faint line-through' : 'text-text'
            }`}
          >
            {task.title}
          </h2>
          <p className="mt-2 text-sm text-faint">
            {task.descriptionMd || 'Description'}
          </p>
        </div>

        {/* subtasks */}
        <Section icon={<ListTree size={13} />} label="Subtasks">
          {task.subtasks.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-1.5">
              {task.subtasks.map((s) => (
                <li key={s.id} className="flex items-center gap-2.5 text-sm">
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                      s.isDone ? 'border-[#4A4A4A] bg-[#3A3A3A]' : 'border-[#4A4A4A]'
                    }`}
                  >
                    {s.isDone && <Check size={10} className="text-[#8A8A8A]" />}
                  </span>
                  <span className={s.isDone ? 'text-faint line-through' : 'text-text'}>
                    {s.title}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-faint">Add subtask</p>
          )}
        </Section>

        {/* checklist */}
        <Section icon={<CheckSquare size={13} />} label="Checklist">
          {task.checklist.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-1.5">
              {task.checklist.map((c) => (
                <li key={c.id} className="flex items-center gap-2.5 text-sm text-text">
                  <span className="h-4 w-4 rounded border border-[#4A4A4A]" />
                  {c.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-faint">Add checklist item</p>
          )}
        </Section>

        {/* priority + date summary rows */}
        <Section icon={<Flag size={13} />} label="Priority">
          <p className={`text-sm capitalize ${FLAG[task.priority]}`}>
            {task.priority === 'none' ? 'None' : task.priority === 'med' ? 'Medium' : task.priority}
          </p>
        </Section>
        <Section icon={<CalendarIcon size={13} />} label="Date">
          <p className="text-sm text-text">{task.dueAt ? formatDue(task.dueAt) : 'No date'}</p>
        </Section>
      </div>

      {/* footer: list it lives in */}
      <div className="flex h-10 shrink-0 items-center border-t border-border px-5 text-xs text-muted">
        {listName}
      </div>
    </aside>
  );
}
