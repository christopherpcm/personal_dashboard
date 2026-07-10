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
    }),
    {
      name: 'flowtick.ui',
      // Only the sidebar-collapse flag is durable; the rest is ephemeral UI state.
      partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed }),
    },
  ),
);
