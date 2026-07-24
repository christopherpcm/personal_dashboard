import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Personal view modes selectable from the ⋯ view menu (plan.md §6.3/§10.4). */
export type PersonalViewMode = 'list' | 'kanban' | 'calendar' | 'timeline' | 'matrix';

/** Sort order applied within a view (plan.md §10.4 sort control). */
export type SortMode = 'default' | 'due' | 'priority' | 'title';

interface UiState {
  /** Task selected in the main list → opens the right detail panel. */
  selectedTaskId: string | null;
  selectTask: (id: string | null) => void;

  /** Collapsed state of task group headers, keyed by `${viewKey}:${groupId}`. */
  collapsedGroups: Record<string, boolean>;
  toggleGroup: (key: string) => void;

  /** Per-view chosen view mode (keyed by viewId), defaulting to `list`. */
  viewModes: Record<string, PersonalViewMode>;
  setViewMode: (viewId: string, mode: PersonalViewMode) => void;

  /** Per-view sort mode. */
  sortModes: Record<string, SortMode>;
  setSortMode: (viewId: string, mode: SortMode) => void;

  /** Per-view "Hide Completed" toggle (view menu). */
  hideCompleted: Record<string, boolean>;
  toggleHideCompleted: (viewId: string) => void;

  /** Global "Hide Details" toggle — hides the secondary meta on task rows. */
  hideDetails: boolean;
  toggleHideDetails: () => void;

  /** Sidebar (zone 2) hidden via the header collapse button (persisted). */
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;

  /** Mobile/tablet nav drawer open state (ephemeral; toggled by the hamburger). */
  navDrawerOpen: boolean;
  setNavDrawerOpen: (open: boolean) => void;

  // -- List-UX: keyboard triage + multi-select (ephemeral, per view) ---------

  /** Keyboard-triage highlighted task id, keyed by viewId. */
  highlightByView: Record<string, string | null>;
  setHighlight: (viewId: string, id: string | null) => void;

  /** Multi-selected task ids, keyed by viewId (NOT persisted). */
  selectionByView: Record<string, string[]>;
  /** Range anchor for shift-click, keyed by viewId. */
  selectionAnchor: Record<string, string | null>;
  /** Toggle a single id in/out of the selection; sets it as the range anchor. */
  toggleSelected: (viewId: string, id: string) => void;
  /** Replace the whole selection for a view (used by shift-range). */
  setSelection: (viewId: string, ids: string[]) => void;
  /** Merge a set of ids into the selection (range union). */
  addSelection: (viewId: string, ids: string[]) => void;
  setAnchor: (viewId: string, id: string | null) => void;
  clearSelection: (viewId: string) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      selectedTaskId: null,
      selectTask: (id) => set((s) => ({ selectedTaskId: s.selectedTaskId === id ? null : id })),

      collapsedGroups: {},
      toggleGroup: (key) =>
        set((s) => ({
          collapsedGroups: { ...s.collapsedGroups, [key]: !s.collapsedGroups[key] },
        })),

      viewModes: {},
      setViewMode: (viewId, mode) =>
        set((s) => ({ viewModes: { ...s.viewModes, [viewId]: mode } })),

      sortModes: {},
      setSortMode: (viewId, mode) =>
        set((s) => ({ sortModes: { ...s.sortModes, [viewId]: mode } })),

      hideCompleted: {},
      toggleHideCompleted: (viewId) =>
        set((s) => ({ hideCompleted: { ...s.hideCompleted, [viewId]: !s.hideCompleted[viewId] } })),

      hideDetails: false,
      toggleHideDetails: () => set((s) => ({ hideDetails: !s.hideDetails })),

      sidebarCollapsed: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),

      navDrawerOpen: false,
      setNavDrawerOpen: (open) => set({ navDrawerOpen: open }),

      highlightByView: {},
      setHighlight: (viewId, id) =>
        set((s) => ({ highlightByView: { ...s.highlightByView, [viewId]: id } })),

      selectionByView: {},
      selectionAnchor: {},
      toggleSelected: (viewId, id) =>
        set((s) => {
          const current = s.selectionByView[viewId] ?? [];
          const next = current.includes(id)
            ? current.filter((x) => x !== id)
            : [...current, id];
          return {
            selectionByView: { ...s.selectionByView, [viewId]: next },
            selectionAnchor: { ...s.selectionAnchor, [viewId]: id },
          };
        }),
      setSelection: (viewId, ids) =>
        set((s) => ({ selectionByView: { ...s.selectionByView, [viewId]: [...new Set(ids)] } })),
      addSelection: (viewId, ids) =>
        set((s) => {
          const merged = new Set([...(s.selectionByView[viewId] ?? []), ...ids]);
          return { selectionByView: { ...s.selectionByView, [viewId]: [...merged] } };
        }),
      setAnchor: (viewId, id) =>
        set((s) => ({ selectionAnchor: { ...s.selectionAnchor, [viewId]: id } })),
      clearSelection: (viewId) =>
        set((s) => ({
          selectionByView: { ...s.selectionByView, [viewId]: [] },
          selectionAnchor: { ...s.selectionAnchor, [viewId]: null },
        })),
    }),
    {
      name: 'flowtick.ui',
      // Only the sidebar-collapse flag is durable; the rest is ephemeral UI state.
      partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed }),
    },
  ),
);
