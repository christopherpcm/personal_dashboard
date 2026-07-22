/**
 * Shared inline "Subtasks" UI for both detail panels (personal DetailPanel and
 * project BoardTaskPanel). Subtasks are now first-class tasks (single level, no
 * nesting): each row is a child task with a complete-toggle, a title that opens
 * that child's own panel, an optional due-date chip, and a delete affordance.
 *
 * Purely presentational — the caller wires create/toggle/open/delete to the
 * appropriate task hooks (personal vs. project), so this file stays agnostic to
 * which panel hosts it.
 */
import { format } from 'date-fns';
import { Check, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent } from 'react';

/** Minimal shape a subtask row needs — satisfied by both Task and ProjectTask. */
export interface SubtaskRow {
  id: string;
  title: string;
  status: 'open' | 'in_progress' | 'review' | 'done' | 'wontdo';
  dueAt?: string | null;
}

export function SubtaskSection({
  subtasks,
  canEdit,
  onCreate,
  onToggleDone,
  onOpenTask,
  onDelete,
}: {
  subtasks: SubtaskRow[];
  canEdit: boolean;
  onCreate: (title: string) => void;
  onToggleDone: (id: string, done: boolean) => void;
  onOpenTask: (id: string) => void;
  /** Omit when the backing store has no task-delete (e.g. project tasks). */
  onDelete?: (id: string) => void;
}) {
  const [value, setValue] = useState('');
  const commit = () => {
    const v = value.trim();
    if (!v) return;
    onCreate(v);
    setValue('');
  };

  return (
    <>
      {subtasks.length > 0 && (
        <ul className="mb-1.5 flex flex-col gap-1.5">
          {subtasks.map((s) => {
            const done = s.status === 'done' || s.status === 'wontdo';
            return (
              <li key={s.id} className="group/subtask flex items-center gap-2.5">
                <button
                  aria-label={done ? 'Mark not done' : 'Mark done'}
                  disabled={!canEdit}
                  onClick={() => onToggleDone(s.id, !done)}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : 'border-[#4A4A4A] hover:border-accent'
                  } ${canEdit ? '' : 'cursor-default'}`}
                >
                  {done && <Check size={10} className="text-[#8A8A8A]" />}
                </button>
                <button
                  onClick={() => onOpenTask(s.id)}
                  className={`min-w-0 flex-1 truncate text-left text-sm hover:text-accent ${
                    done ? 'text-faint line-through' : 'text-text'
                  }`}
                >
                  {s.title}
                </button>
                {s.dueAt && (
                  <span className="shrink-0 text-xs text-muted">
                    {format(new Date(s.dueAt), 'd MMM')}
                  </span>
                )}
                {canEdit && onDelete && (
                  <button
                    aria-label="Delete subtask"
                    onClick={() => onDelete(s.id)}
                    className="shrink-0 text-faint opacity-0 transition-opacity hover:text-overdue group-hover/subtask:opacity-100"
                  >
                    <X size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && (
        <div className="flex items-center gap-2">
          <Plus size={13} className="shrink-0 text-faint" />
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              if (e.key === 'Enter') commit();
            }}
            onBlur={commit}
            placeholder="Add subtask"
            className="h-7 min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-faint focus:outline-none"
          />
        </div>
      )}
      {!canEdit && subtasks.length === 0 && <p className="text-xs text-faint">No subtasks.</p>}
    </>
  );
}
