import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface WorkspaceSummary {
  id: string;
  name: string;
  role?: string;
}

interface WorkspaceState {
  activeWorkspaceId: string | null;
  workspaces: WorkspaceSummary[];
  setActiveWorkspace: (id: string) => void;
  setWorkspaces: (list: WorkspaceSummary[]) => void;
  reset: () => void;
}

/** Persisted so a reload lands in the same workspace (plan §Deliverable 4). */
export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      activeWorkspaceId: null,
      workspaces: [],
      setActiveWorkspace: (id) => set({ activeWorkspaceId: id }),
      setWorkspaces: (list) =>
        set((s) => ({
          workspaces: list,
          activeWorkspaceId:
            s.activeWorkspaceId && list.some((w) => w.id === s.activeWorkspaceId)
              ? s.activeWorkspaceId
              : (list[0]?.id ?? null),
        })),
      reset: () => set({ activeWorkspaceId: null, workspaces: [] }),
    }),
    { name: 'flowtick.workspace' },
  ),
);

/** Non-hook accessor for the API client header injection. */
export function getActiveWorkspaceId(): string | null {
  return useWorkspaceStore.getState().activeWorkspaceId;
}
