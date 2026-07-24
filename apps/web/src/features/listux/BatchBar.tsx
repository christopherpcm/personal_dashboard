import { addDays, format, startOfDay } from 'date-fns';
import { CalendarClock, Check, Flag, FolderInput, Tag as TagIcon, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useLists, useTags } from '../../data/hooks';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useUiStore } from '../../store/uiStore';
import { PRIORITY_COLOR, PRIORITY_COLUMNS } from '../views/taskViewHelpers';
import { useListUx } from './ListUxContext';
import { useTaskActions } from './useTaskActions';

type MenuKind = 'postpone' | 'move' | 'priority' | 'tag';

const dateKey = (d: Date) => format(d, 'yyyy-MM-dd');

function Menu({ children }: { children: ReactNode }) {
  return (
    <div
      data-listux-popover
      className="absolute bottom-full left-1/2 mb-2 max-h-64 min-w-[190px] -translate-x-1/2 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-popover"
    >
      {children}
    </div>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
    >
      {children}
    </button>
  );
}

function BarButton({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 rounded px-2.5 py-1.5 text-sm text-text transition-colors hover:bg-surface-hover"
    >
      <span className="text-muted">{icon}</span>
      {label}
    </button>
  );
}

/**
 * Floating batch-action bar (scope §3). Appears when ≥1 row is selected in the
 * current view. Each action runs through the undoable action layer (one toast
 * per batch) and then clears the selection.
 */
export function BatchBar() {
  const ctx = useListUx();
  const viewId = ctx?.viewId ?? '';
  const selectionIds = useUiStore((s) => s.selectionByView[viewId]);
  const clearSelection = useUiStore((s) => s.clearSelection);
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const { isDesktop } = useBreakpoint();
  const actions = useTaskActions();
  const { data: lists } = useLists();
  const { data: tags } = useTags();
  const [menu, setMenu] = useState<MenuKind | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const ids = useMemo(() => selectionIds ?? [], [selectionIds]);
  const selected = useMemo(
    () => (ctx?.tasks ?? []).filter((t) => ids.includes(t.id)),
    [ctx?.tasks, ids],
  );
  const count = ids.length;

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  if (!ctx || count === 0) return null;
  // On phone/tablet the task detail is a full-screen overlay (z-40). This bar is
  // z-[60], so it would float over that focused view — step aside while it is
  // open. Desktop shows the detail as an in-flow column, so nothing changes.
  if (!isDesktop && selectedTaskId) return null;

  const finish = (result: Promise<void> | void) => {
    void Promise.resolve(result);
    setMenu(null);
    clearSelection(viewId);
  };

  const toggleMenu = (kind: MenuKind) => setMenu((m) => (m === kind ? null : kind));

  const today = startOfDay(new Date());

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Bulk task actions"
      className="fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1.5 shadow-popover"
    >
      <span className="px-2 text-sm font-medium text-text">{count} selected</span>
      <span className="mx-1 h-5 w-px bg-border" />

      <BarButton
        icon={<Check size={15} />}
        label="Complete"
        onClick={() => finish(actions.completeTasks(selected))}
      />

      {/* Postpone */}
      <div className="relative">
        <BarButton
          icon={<CalendarClock size={15} />}
          label="Postpone"
          onClick={() => toggleMenu('postpone')}
        />
        {menu === 'postpone' && (
          <Menu>
            <MenuItem onClick={() => finish(actions.postponeTo(selected, dateKey(today)))}>
              Today
            </MenuItem>
            <MenuItem onClick={() => finish(actions.postponeTo(selected, dateKey(addDays(today, 1))))}>
              Tomorrow
            </MenuItem>
            <MenuItem onClick={() => finish(actions.postponeTo(selected, dateKey(addDays(today, 7))))}>
              Next week
            </MenuItem>
            <div className="mt-1 border-t border-border px-2.5 pb-1 pt-2">
              <label className="mb-1 block text-[11px] uppercase tracking-wide text-faint">
                Pick a date
              </label>
              <input
                type="date"
                aria-label="Postpone to date"
                onChange={(e) => {
                  if (e.target.value) finish(actions.postponeTo(selected, e.target.value));
                }}
                className="h-7 w-full rounded border border-border bg-canvas px-1.5 text-xs text-text focus:border-accent focus:outline-none"
              />
            </div>
          </Menu>
        )}
      </div>

      {/* Move to list */}
      <div className="relative">
        <BarButton
          icon={<FolderInput size={15} />}
          label="Move"
          onClick={() => toggleMenu('move')}
        />
        {menu === 'move' && (
          <Menu>
            {(lists ?? []).map((l) => (
              <MenuItem key={l.id} onClick={() => finish(actions.moveToList(selected, l.id, l.name))}>
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: l.color }}
                />
                <span className="truncate">{l.name}</span>
              </MenuItem>
            ))}
          </Menu>
        )}
      </div>

      {/* Set priority */}
      <div className="relative">
        <BarButton
          icon={<Flag size={15} />}
          label="Priority"
          onClick={() => toggleMenu('priority')}
        />
        {menu === 'priority' && (
          <Menu>
            {PRIORITY_COLUMNS.map((p) => (
              <MenuItem key={p.value} onClick={() => finish(actions.setPriority(selected, p.value))}>
                <Flag size={14} style={{ color: PRIORITY_COLOR[p.value] }} />
                {p.label}
              </MenuItem>
            ))}
          </Menu>
        )}
      </div>

      {/* Add tag */}
      <div className="relative">
        <BarButton icon={<TagIcon size={15} />} label="Tag" onClick={() => toggleMenu('tag')} />
        {menu === 'tag' && (
          <Menu>
            {(tags ?? []).length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-faint">No tags yet</p>
            ) : (
              (tags ?? []).map((t) => (
                <MenuItem key={t.id} onClick={() => finish(actions.addTag(selected, t.id, t.name))}>
                  <span className="text-muted">#</span>
                  <span className="truncate">{t.name}</span>
                </MenuItem>
              ))
            )}
          </Menu>
        )}
      </div>

      <BarButton
        icon={<Trash2 size={15} />}
        label="Trash"
        onClick={() => finish(actions.trashTasks(selected))}
      />

      <span className="mx-1 h-5 w-px bg-border" />
      <button
        aria-label="Clear selection"
        title="Clear selection"
        onClick={() => {
          setMenu(null);
          clearSelection(viewId);
        }}
        className="flex h-7 w-7 items-center justify-center rounded text-muted transition-colors hover:bg-surface-hover hover:text-text"
      >
        <X size={16} />
      </button>
    </div>
  );
}
