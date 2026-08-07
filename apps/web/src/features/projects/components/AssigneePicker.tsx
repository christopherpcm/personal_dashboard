/**
 * Assignee picker popover — multi-select over project members, with one of
 * the checked members designated PRIMARY (star). Used on the backlog rows
 * and in the task panel. Assignment is restricted to project members by the
 * backend (plan.md §7.1).
 */
import { Check, Star } from 'lucide-react';
import { useState } from 'react';

import type { ProjectMember } from '../types';
import { memberLabel } from '../types';
import { Avatar } from './ui';

export function AssigneePicker({
  members,
  assigneeIds,
  primaryAssigneeId,
  onToggle,
  onMakePrimary,
  disabled,
  size = 22,
}: {
  members: ProjectMember[];
  /** Full assignee set (primary included). */
  assigneeIds: string[];
  primaryAssigneeId: string | null;
  /** Add/remove a member from the assignee set. */
  onToggle: (userId: string) => void;
  /** Promote an already-checked member to primary. */
  onMakePrimary: (userId: string) => void;
  disabled?: boolean;
  size?: number;
}) {
  const [open, setOpen] = useState(false);
  const primary = members.find((m) => m.userId === primaryAssigneeId) ?? null;
  const extraCount = Math.max(assigneeIds.length - (primaryAssigneeId ? 1 : 0), 0);
  const title =
    assigneeIds.length === 0
      ? 'Unassigned'
      : [primary ? memberLabel(primary) : 'Assigned', extraCount > 0 ? `+${extraCount} more` : null]
          .filter(Boolean)
          .join(' ');

  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-label="Assignees"
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((o) => !o);
        }}
        className={disabled ? 'flex items-center' : 'flex cursor-pointer items-center'}
      >
        <Avatar
          user={
            primary ??
            (primaryAssigneeId ? { userId: primaryAssigneeId, displayName: null, email: '?' } : null)
          }
          size={size}
        />
        {extraCount > 0 && (
          <span
            className="-ml-1.5 flex items-center justify-center rounded-full border border-border bg-surface text-[10px] font-medium text-muted"
            style={{ width: size * 0.7, height: size * 0.7 }}
          >
            +{extraCount}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-1 max-h-72 w-60 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-popover">
            {members.map((m) => {
              const checked = assigneeIds.includes(m.userId);
              const isPrimary = m.userId === primaryAssigneeId;
              return (
                <div
                  key={m.userId}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
                >
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggle(m.userId);
                    }}
                    className="flex flex-1 items-center gap-2 text-left"
                  >
                    <span className="flex w-4 shrink-0 items-center justify-center rounded border border-border">
                      {checked && <Check size={12} className="text-accent" />}
                    </span>
                    <Avatar user={m} size={18} />
                    <span className="min-w-0 flex-1 truncate">{memberLabel(m)}</span>
                  </button>
                  {checked && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onMakePrimary(m.userId);
                      }}
                      title={isPrimary ? 'Primary assignee' : 'Make primary'}
                      className="shrink-0"
                    >
                      <Star
                        size={13}
                        className={isPrimary ? 'fill-accent text-accent' : 'text-faint hover:text-muted'}
                      />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
