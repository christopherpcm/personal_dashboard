import { createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

import type { Task } from '../../data/types';
import { useUiStore } from '../../store/uiStore';

interface ListUxContextValue {
  viewId: string;
  /** Keyboard triage + multi-select enabled for this view (off in trash/completed). */
  active: boolean;
  /** Visible task ids in on-screen order (across groups, collapsed excluded). */
  orderedIds: string[];
  /** Visible task objects, same order — batch bar reads prior state from these. */
  tasks: Task[];
  /** Body-click handler that resolves plain / ctrl-cmd / shift-range intent. */
  onRowClick: (e: ReactMouseEvent, taskId: string) => void;
}

const ListUxContext = createContext<ListUxContextValue | null>(null);

export function useListUx(): ListUxContextValue | null {
  return useContext(ListUxContext);
}

export function ListUxProvider({
  viewId,
  active,
  tasks,
  children,
}: {
  viewId: string;
  active: boolean;
  tasks: Task[];
  children: ReactNode;
}) {
  const orderedIds = useMemo(() => tasks.map((t) => t.id), [tasks]);

  const selectTask = useUiStore((s) => s.selectTask);
  const toggleSelected = useUiStore((s) => s.toggleSelected);
  const addSelection = useUiStore((s) => s.addSelection);
  const clearSelection = useUiStore((s) => s.clearSelection);
  const setAnchor = useUiStore((s) => s.setAnchor);
  const setHighlight = useUiStore((s) => s.setHighlight);

  const onRowClick = useCallback(
    (e: ReactMouseEvent, taskId: string) => {
      if (!active) {
        selectTask(taskId);
        return;
      }
      // Range select from the anchor (or current highlight) to the clicked row.
      if (e.shiftKey) {
        const state = useUiStore.getState();
        const anchor = state.selectionAnchor[viewId] ?? state.highlightByView[viewId] ?? taskId;
        const a = orderedIds.indexOf(anchor);
        const b = orderedIds.indexOf(taskId);
        if (a >= 0 && b >= 0) {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          addSelection(viewId, orderedIds.slice(lo, hi + 1));
        } else {
          toggleSelected(viewId, taskId);
        }
        setHighlight(viewId, taskId);
        return;
      }
      // Toggle a single row into/out of the selection.
      if (e.metaKey || e.ctrlKey) {
        toggleSelected(viewId, taskId);
        setHighlight(viewId, taskId);
        return;
      }
      // Plain click: drop any selection, open the task, move the highlight.
      clearSelection(viewId);
      setAnchor(viewId, taskId);
      setHighlight(viewId, taskId);
      selectTask(taskId);
    },
    [
      active,
      viewId,
      orderedIds,
      selectTask,
      toggleSelected,
      addSelection,
      clearSelection,
      setAnchor,
      setHighlight,
    ],
  );

  // Selection + highlight are per-view and ephemeral: clear on view change/unmount.
  useEffect(
    () => () => {
      clearSelection(viewId);
      setHighlight(viewId, null);
    },
    [viewId, clearSelection, setHighlight],
  );

  const value = useMemo<ListUxContextValue>(
    () => ({ viewId, active, orderedIds, tasks, onRowClick }),
    [viewId, active, orderedIds, tasks, onRowClick],
  );

  return <ListUxContext.Provider value={value}>{children}</ListUxContext.Provider>;
}
