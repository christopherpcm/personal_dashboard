import { create } from 'zustand';

interface UiState {
  /** Task selected in the main list → opens the right detail panel. */
  selectedTaskId: string | null;
  selectTask: (id: string | null) => void;

  /** Collapsed state of task group headers, keyed by `${viewKey}:${groupId}`. */
  collapsedGroups: Record<string, boolean>;
  toggleGroup: (key: string) => void;
}

export const useUiStore = create<UiState>((set) => ({
  selectedTaskId: null,
  selectTask: (id) =>
    set((s) => ({ selectedTaskId: s.selectedTaskId === id ? null : id })),

  collapsedGroups: {},
  toggleGroup: (key) =>
    set((s) => ({
      collapsedGroups: { ...s.collapsedGroups, [key]: !s.collapsedGroups[key] },
    })),
}));
