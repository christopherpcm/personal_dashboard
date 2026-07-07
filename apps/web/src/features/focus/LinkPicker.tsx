/**
 * Link picker popover — attach the focus session to an open task or one of the
 * caller's habits. Read-only over the tasks/habits APIs; picking sets the
 * pending link on the focus store (breaks are never linked). Tasks tab is shown
 * only when the tasks route is reachable (empty otherwise — see api.ts).
 */
import { Check, X } from 'lucide-react';
import { useState } from 'react';

import { useHabitLinkTargets, useTaskLinkTargets } from './api';
import type { Link } from './store';
import type { LinkTarget } from './types';

export function LinkPicker({
  current,
  onPick,
  onClose,
}: {
  current: Link | null;
  onPick: (link: Link | null) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'habit' | 'task'>('habit');
  const habits = useHabitLinkTargets();
  const tasks = useTaskLinkTargets(tab === 'task');

  const list: LinkTarget[] = tab === 'habit' ? (habits.data ?? []) : (tasks.data ?? []);
  const loading = tab === 'habit' ? habits.isLoading : tasks.isLoading;

  const pick = (t: LinkTarget) => {
    if (current?.id === t.id && current.kind === t.kind) {
      onPick(null); // toggle off
    } else {
      onPick({ kind: t.kind, id: t.id, label: t.label });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Link focus session"
        className="w-[340px] rounded bg-surface p-3 shadow-popover"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center">
          <h2 className="flex-1 text-sm font-semibold text-text">Link session</h2>
          <button aria-label="Close" onClick={onClose} className="text-muted hover:text-text">
            <X size={16} />
          </button>
        </div>

        <div className="mb-2 flex gap-1">
          {(
            [
              ['habit', 'Habits'],
              ['task', 'Tasks'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`h-7 rounded px-3 text-xs ${
                tab === k
                  ? 'bg-accent-soft text-accent'
                  : 'text-muted hover:bg-surface-hover hover:text-text'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {current && (
          <button
            onClick={() => {
              onPick(null);
              onClose();
            }}
            className="mb-2 h-7 w-full rounded border border-border text-xs text-muted hover:text-text"
          >
            Unlink “{current.label}”
          </button>
        )}

        <div className="max-h-64 overflow-y-auto">
          {loading && <p className="px-2 py-2 text-xs text-faint">Loading…</p>}
          {!loading && list.length === 0 && (
            <p className="px-2 py-3 text-xs text-faint">
              {tab === 'task'
                ? 'No open tasks to link.'
                : 'No active habits yet — create one on the Habits page.'}
            </p>
          )}
          {list.map((t) => {
            const selected = current?.id === t.id && current.kind === t.kind;
            return (
              <button
                key={`${t.kind}:${t.id}`}
                onClick={() => pick(t)}
                className={`flex h-9 w-full items-center gap-2 rounded px-2 text-left text-sm ${
                  selected ? 'bg-selected text-text' : 'text-text hover:bg-surface-hover'
                }`}
              >
                {t.kind === 'habit' && <span className="w-5 text-center">{t.icon ?? '✅'}</span>}
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
                {selected && <Check size={15} className="text-accent" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
