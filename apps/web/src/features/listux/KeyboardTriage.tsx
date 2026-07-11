import { useEffect, useRef } from 'react';

import { usePaletteStore } from '../palette/paletteStore';
import type { Task } from '../../data/types';
import { useUiStore } from '../../store/uiStore';
import { useHelpStore } from './helpStore';
import { useListUx } from './ListUxContext';
import { useTaskActions } from './useTaskActions';
import type { TaskActions } from './useTaskActions';

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable;
}

/** True when a modal/popover is open that should own the keyboard. */
function overlayOpen(): boolean {
  if (usePaletteStore.getState().open) return true;
  return !!document.querySelector('[role="dialog"], [data-listux-popover]');
}

function scrollRowIntoView(id: string) {
  document
    .querySelector(`[data-task-row="${CSS.escape(id)}"]`)
    ?.scrollIntoView({ block: 'nearest' });
}

interface TriageRefs {
  active: boolean;
  viewId: string;
  orderedIds: string[];
  tasks: Task[];
  actions: TaskActions;
}

/**
 * Keyboard triage layer (scope §2). Mounted inside the list-mode ListUxProvider
 * so it sees the visible task order. Attaches a single window keydown listener;
 * dynamic data is read through a ref to avoid re-subscribing on every list
 * change. Never fires while typing, when a dialog/palette is open, or when
 * Ctrl/Cmd/Alt is held (the command palette owns Ctrl/Cmd+K).
 */
export function KeyboardTriage() {
  const ctx = useListUx();
  const actions = useTaskActions();

  const refs = useRef<TriageRefs>({
    active: false,
    viewId: '',
    orderedIds: [],
    tasks: [],
    actions,
  });
  refs.current = {
    active: ctx?.active ?? false,
    viewId: ctx?.viewId ?? '',
    orderedIds: ctx?.orderedIds ?? [],
    tasks: ctx?.tasks ?? [],
    actions,
  };

  useEffect(() => {
    const store = useUiStore;

    const highlightedTask = (): Task | null => {
      const { tasks, viewId } = refs.current;
      const id = store.getState().highlightByView[viewId];
      return id ? (tasks.find((t) => t.id === id) ?? null) : null;
    };

    const moveHighlight = (delta: number) => {
      const { orderedIds, viewId } = refs.current;
      if (orderedIds.length === 0) return;
      const cur = store.getState().highlightByView[viewId] ?? null;
      const idx = cur ? orderedIds.indexOf(cur) : -1;
      const next =
        idx === -1
          ? delta > 0
            ? 0
            : orderedIds.length - 1
          : Math.min(orderedIds.length - 1, Math.max(0, idx + delta));
      const nextId = orderedIds[next];
      if (!nextId) return;
      store.getState().setHighlight(viewId, nextId);
      scrollRowIntoView(nextId);
    };

    const advanceAfter = (id: string) => {
      const { orderedIds, viewId } = refs.current;
      const idx = orderedIds.indexOf(id);
      const nextId = orderedIds[idx + 1] ?? orderedIds[idx - 1] ?? null;
      store.getState().setHighlight(viewId, nextId);
      if (nextId) scrollRowIntoView(nextId);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const { active, viewId, actions: act } = refs.current;
      if (!active) return;
      if (e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      if (overlayOpen()) return;

      const key = e.key;

      if (key === 'j' || key === 'ArrowDown') {
        e.preventDefault();
        moveHighlight(1);
        return;
      }
      if (key === 'k' || key === 'ArrowUp') {
        e.preventDefault();
        moveHighlight(-1);
        return;
      }
      if (key === '?') {
        e.preventDefault();
        useHelpStore.getState().toggle();
        return;
      }
      if (key === 'Escape') {
        const sel = store.getState().selectionByView[viewId] ?? [];
        if (sel.length > 0) store.getState().clearSelection(viewId);
        else store.getState().setHighlight(viewId, null);
        return;
      }

      const task = highlightedTask();
      if (!task) return;

      switch (key) {
        case 'Enter':
        case 'o':
          e.preventDefault();
          store.getState().selectTask(task.id);
          break;
        case 'e':
          e.preventDefault();
          void act.completeTasks([task]);
          advanceAfter(task.id);
          break;
        case 'Delete':
          e.preventDefault();
          void act.trashTasks([task]);
          advanceAfter(task.id);
          break;
        case 'x':
          e.preventDefault();
          store.getState().toggleSelected(viewId, task.id);
          break;
        case 't':
          e.preventDefault();
          void act.dueToday([task], { toast: false });
          break;
        case 'w':
          e.preventDefault();
          void act.dueNextWeek([task], { toast: false });
          break;
        case '1':
          e.preventDefault();
          void act.setPriority([task], 'high', { toast: false });
          break;
        case '2':
          e.preventDefault();
          void act.setPriority([task], 'med', { toast: false });
          break;
        case '3':
          e.preventDefault();
          void act.setPriority([task], 'low', { toast: false });
          break;
        case '4':
          e.preventDefault();
          void act.setPriority([task], 'none', { toast: false });
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return null;
}
