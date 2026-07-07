/**
 * Header controls per plan.md §10.4:
 *  - View menu (⋯): a row of view-toggle icons (List / Kanban / Timeline /
 *    Calendar / Matrix) on top, then Hide Completed and Hide Details toggles.
 *  - Sort control (up-down arrows): due date / priority / title / custom.
 */
import {
  ArrowUpDown,
  Calendar as CalendarIcon,
  Check,
  ChartGantt,
  Ellipsis,
  Grid2x2,
  List as ListIcon,
  SquareKanban,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useUiStore, type PersonalViewMode, type SortMode } from '../../store/uiStore';

const VIEW_ICONS: { mode: PersonalViewMode; icon: ReactNode; label: string }[] = [
  { mode: 'list', icon: <ListIcon size={16} />, label: 'List' },
  { mode: 'kanban', icon: <SquareKanban size={16} />, label: 'Kanban' },
  { mode: 'timeline', icon: <ChartGantt size={16} />, label: 'Timeline' },
  { mode: 'calendar', icon: <CalendarIcon size={16} />, label: 'Calendar' },
  { mode: 'matrix', icon: <Grid2x2 size={16} />, label: 'Matrix' },
];

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'default', label: 'Custom (drag order)' },
  { value: 'due', label: 'Due date' },
  { value: 'priority', label: 'Priority' },
  { value: 'title', label: 'Title' },
];

/** Small self-closing popover anchored under its trigger. */
function Popover({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-md border border-border bg-surface py-1.5 shadow-popover"
    >
      {children}
    </div>
  );
}

function MenuRow({
  label,
  checked,
  onClick,
}: {
  label: string;
  checked?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
    >
      <span className="min-w-0 flex-1">{label}</span>
      {checked && <Check size={14} className="text-accent" />}
    </button>
  );
}

export function SortControl({ viewId }: { viewId: string }) {
  const [open, setOpen] = useState(false);
  const sortMode = useUiStore((s) => s.sortModes[viewId] ?? 'default');
  const setSortMode = useUiStore((s) => s.setSortMode);
  return (
    <div className="relative">
      <button
        className={open || sortMode !== 'default' ? 'text-accent' : 'hover:text-text'}
        aria-label="Sort"
        title="Sort"
        onClick={() => setOpen((o) => !o)}
      >
        <ArrowUpDown size={16} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)}>
        <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium uppercase tracking-wide text-faint">
          Sort by
        </div>
        {SORT_OPTIONS.map((o) => (
          <MenuRow
            key={o.value}
            label={o.label}
            checked={sortMode === o.value}
            onClick={() => {
              setSortMode(viewId, o.value);
              setOpen(false);
            }}
          />
        ))}
      </Popover>
    </div>
  );
}

export function ViewMenu({ viewId }: { viewId: string }) {
  const [open, setOpen] = useState(false);
  const mode = useUiStore((s) => s.viewModes[viewId] ?? 'list');
  const setViewMode = useUiStore((s) => s.setViewMode);
  const hideCompleted = useUiStore((s) => !!s.hideCompleted[viewId]);
  const toggleHideCompleted = useUiStore((s) => s.toggleHideCompleted);
  const hideDetails = useUiStore((s) => s.hideDetails);
  const toggleHideDetails = useUiStore((s) => s.toggleHideDetails);

  return (
    <div className="relative">
      <button
        className={open ? 'text-accent' : 'hover:text-text'}
        aria-label="More options"
        title="View options"
        onClick={() => setOpen((o) => !o)}
      >
        <Ellipsis size={18} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)}>
        {/* view-toggle icon row (§10.4) */}
        <div className="mb-1 flex items-center justify-between border-b border-border px-3 pb-2 pt-0.5">
          {VIEW_ICONS.map((v) => (
            <button
              key={v.mode}
              aria-label={`${v.label} view`}
              title={v.label}
              onClick={() => {
                setViewMode(viewId, v.mode);
                setOpen(false);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded ${
                mode === v.mode
                  ? 'bg-accent-soft text-accent'
                  : 'text-muted hover:bg-surface-hover hover:text-text'
              }`}
            >
              {v.icon}
            </button>
          ))}
        </div>
        <MenuRow
          label="Hide Completed"
          checked={hideCompleted}
          onClick={() => toggleHideCompleted(viewId)}
        />
        <MenuRow label="Hide Details" checked={hideDetails} onClick={toggleHideDetails} />
      </Popover>
    </div>
  );
}
