/**
 * Label switcher for the board/backlog — the "board per label" UX, implemented
 * as a FILTER over the one board rather than duplicated boards. Options:
 * `All tasks` · each project label · `Unlabeled`, plus a "Manage labels…" entry
 * for viewers who hold `project.labels.manage` (UX gating only — the backend is
 * authoritative).
 *
 * The selection lives in ProjectPage and is passed down to Board + Backlog.
 */
import { Check, ChevronDown, Settings2, Tag } from 'lucide-react';
import { useState } from 'react';

import type { ProjectLabel } from '../types';
import { LabelDot, labelColorOf } from './ui';
import { LabelManagerDialog } from './LabelManagerDialog';

/**
 * Board/backlog label filter: `'all'`, `'unlabeled'`, or a label id.
 * (Label ids are uuids, so they never collide with the two sentinels.)
 */
export type LabelFilter = 'all' | 'unlabeled' | string;

/** Apply the switcher's selection to a task list. Callers filter BEFORE grouping. */
export function filterTasksByLabel<T extends { projectLabelId?: string | null }>(
  tasks: T[],
  filter: LabelFilter,
): T[] {
  if (filter === 'all') return tasks;
  if (filter === 'unlabeled') return tasks.filter((t) => t.projectLabelId == null);
  return tasks.filter((t) => t.projectLabelId === filter);
}

export function LabelSwitcher({
  projectId,
  labels,
  selected,
  onSelect,
  canManage,
}: {
  projectId: string;
  labels: ProjectLabel[];
  selected: LabelFilter;
  onSelect: (filter: LabelFilter) => void;
  /** Viewer holds `project.labels.manage` — shows the "Manage labels…" entry. */
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);

  const current = labels.find((l) => l.id === selected) ?? null;
  const buttonLabel =
    selected === 'all' ? 'All tasks' : selected === 'unlabeled' ? 'Unlabeled' : (current?.name ?? 'All tasks');

  const pick = (filter: LabelFilter) => {
    onSelect(filter);
    setOpen(false);
  };

  const Option = ({
    active,
    onClick,
    children,
  }: {
    active: boolean;
    onClick: () => void;
    children: React.ReactNode;
  }) => (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
    >
      <span className="w-4">{active && <Check size={13} className="text-accent" />}</span>
      {children}
    </button>
  );

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        title="Filter by label"
        aria-label="Filter by label"
        className="flex items-center gap-1.5 rounded border border-border px-2.5 py-1 text-sm text-text hover:bg-surface-hover"
      >
        {current ? (
          <LabelDot color={labelColorOf(current)} />
        ) : (
          <Tag size={13} className="text-muted" />
        )}
        <span className="max-w-28 truncate">{buttonLabel}</span>
        <ChevronDown size={14} className="text-muted" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 z-20 mt-1 max-h-72 w-56 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-popover">
            <Option active={selected === 'all'} onClick={() => pick('all')}>
              All tasks
            </Option>
            {labels.map((l) => (
              <Option key={l.id} active={selected === l.id} onClick={() => pick(l.id)}>
                <LabelDot color={labelColorOf(l)} />
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
              </Option>
            ))}
            <Option active={selected === 'unlabeled'} onClick={() => pick('unlabeled')}>
              <span className="text-muted">Unlabeled</span>
            </Option>
            {canManage && (
              <>
                <div className="my-1 border-t border-border" />
                <button
                  onClick={() => {
                    setOpen(false);
                    setManageOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-muted hover:bg-surface-hover hover:text-text"
                >
                  <span className="w-4">
                    <Settings2 size={13} />
                  </span>
                  Manage labels…
                </button>
              </>
            )}
          </div>
        </>
      )}
      {manageOpen && (
        <LabelManagerDialog
          projectId={projectId}
          labels={labels}
          onClose={() => setManageOpen(false)}
          onDeleted={(id) => {
            if (selected === id) onSelect('all');
          }}
        />
      )}
    </div>
  );
}
