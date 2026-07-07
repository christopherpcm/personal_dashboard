/**
 * Assignee picker popover — pick a project member (or Unassigned). Used on the
 * backlog rows and in the task panel. Assignment is restricted to project
 * members by the backend (plan.md §7.1).
 */
import { Check } from 'lucide-react';
import { useState } from 'react';

import type { ProjectMember } from '../types';
import { memberLabel } from '../types';
import { Avatar } from './ui';

export function AssigneePicker({
  members,
  assigneeId,
  onChange,
  disabled,
  size = 22,
}: {
  members: ProjectMember[];
  assigneeId: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  size?: number;
}) {
  const [open, setOpen] = useState(false);
  const assignee = members.find((m) => m.userId === assigneeId) ?? null;

  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-label="Assignee"
        title={assignee ? memberLabel(assignee) : 'Unassigned'}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((o) => !o);
        }}
        className={disabled ? 'cursor-default' : 'cursor-pointer'}
      >
        <Avatar
          user={
            assignee ?? (assigneeId ? { userId: assigneeId, displayName: null, email: '?' } : null)
          }
          size={size}
        />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-1 max-h-64 w-52 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-popover">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
            >
              <span className="w-4">
                {assigneeId === null && <Check size={13} className="text-accent" />}
              </span>
              <Avatar user={null} size={18} />
              <span className="text-muted">Unassigned</span>
            </button>
            {members.map((m) => (
              <button
                key={m.userId}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(m.userId);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
              >
                <span className="w-4">
                  {assigneeId === m.userId && <Check size={13} className="text-accent" />}
                </span>
                <Avatar user={m} size={18} />
                <span className="min-w-0 flex-1 truncate">{memberLabel(m)}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
