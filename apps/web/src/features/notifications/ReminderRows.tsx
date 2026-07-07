/**
 * Reminders section for the task detail panel (plan.md §6.5): list, quick
 * presets (at time / 5m / 30m / 1h / 1d before), custom date-time, push
 * toggle per new reminder, remove. Mounted with ONE line in DetailPanel.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { AlarmClock, BellRing, Plus, X } from 'lucide-react';
import { useRef, useState } from 'react';

import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { createReminder, deleteReminder, listReminders, type Reminder } from './api';

const PRESETS: { label: string; minutesBefore: number }[] = [
  { label: 'At time of task', minutesBefore: 0 },
  { label: '5 minutes before', minutesBefore: 5 },
  { label: '30 minutes before', minutesBefore: 30 },
  { label: '1 hour before', minutesBefore: 60 },
  { label: '1 day before', minutesBefore: 1440 },
];

function label(r: Reminder): string {
  if (r.offsetMinutes !== null) {
    const preset = PRESETS.find((p) => p.minutesBefore === r.offsetMinutes);
    if (preset) return preset.label;
    return `${r.offsetMinutes}m before`;
  }
  return format(new Date(r.remindAt), 'MMM d, HH:mm');
}

export function ReminderRows({
  taskId,
  dueAt,
  disabled = false,
}: {
  taskId: string;
  dueAt: string | null;
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [customAt, setCustomAt] = useState('');
  const [push, setPush] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: reminders } = useQuery({
    queryKey: ['reminders', taskId],
    queryFn: () => listReminders(taskId),
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['reminders', taskId] });
  const add = useMutation({
    mutationFn: (input: { remindAt?: string; minutesBefore?: number }) =>
      createReminder(taskId, { ...input, channel: push ? 'push' : 'inapp' }),
    onSuccess: () => {
      invalidate();
      setMenuOpen(false);
      setCustomAt('');
    },
  });
  const remove = useMutation({ mutationFn: deleteReminder, onSuccess: invalidate });

  useFocusTrap(menuRef, menuOpen, () => setMenuOpen(false));

  return (
    <div className="border-t border-border px-5 py-3">
      <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted">
        <AlarmClock size={13} />
        Reminders
      </div>

      {(reminders ?? []).length > 0 && (
        <ul className="mb-1.5 flex flex-col gap-1.5">
          {(reminders ?? []).map((r) => (
            <li key={r.id} className="group/reminder flex items-center gap-2.5 text-sm">
              {r.channel === 'push' ? (
                <BellRing size={13} className="shrink-0 text-accent" />
              ) : (
                <AlarmClock size={13} className="shrink-0 text-muted" />
              )}
              <span className={`min-w-0 flex-1 truncate ${r.dispatchedAt ? 'text-faint' : 'text-text'}`}>
                {label(r)}
                {r.dispatchedAt && <span className="ml-1.5 text-xs text-faint">(sent)</span>}
              </span>
              {!disabled && (
                <button
                  aria-label="Remove reminder"
                  onClick={() => remove.mutate(r.id)}
                  className="text-faint opacity-0 transition-opacity hover:text-overdue group-hover/reminder:opacity-100"
                >
                  <X size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!disabled && (
        <div className="relative">
          <button
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 text-sm text-faint hover:text-accent"
          >
            <Plus size={13} />
            Add reminder
          </button>

          {menuOpen && (
            <div
              ref={menuRef}
              role="menu"
              aria-label="Add reminder"
              className="absolute left-0 top-7 z-40 w-64 rounded-lg border border-border bg-surface p-1.5 shadow-[var(--shadow)]"
            >
              {PRESETS.map((p) => (
                <button
                  key={p.minutesBefore}
                  role="menuitem"
                  disabled={!dueAt}
                  title={dueAt ? undefined : 'Set a due date first'}
                  onClick={() => add.mutate({ minutesBefore: p.minutesBefore })}
                  className="flex w-full items-center rounded px-2.5 py-1.5 text-left text-sm text-text hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {p.label}
                </button>
              ))}
              <div className="my-1.5 border-t border-border" />
              <div className="flex items-center gap-1.5 px-2.5 pb-1.5">
                <input
                  type="datetime-local"
                  value={customAt}
                  onChange={(e) => setCustomAt(e.target.value)}
                  aria-label="Custom reminder time"
                  className="h-7 min-w-0 flex-1 rounded bg-surface-hover px-1.5 text-xs text-text [color-scheme:dark] focus:outline-none"
                />
                <button
                  disabled={!customAt}
                  onClick={() =>
                    customAt && add.mutate({ remindAt: new Date(customAt).toISOString() })
                  }
                  className="rounded bg-accent px-2 py-1 text-xs text-white hover:bg-accent-hover disabled:opacity-40"
                >
                  Add
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 px-2.5 pb-1 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={push}
                  onChange={(e) => setPush(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Also send a browser push notification
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
