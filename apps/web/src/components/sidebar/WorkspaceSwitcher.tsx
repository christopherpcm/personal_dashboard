/**
 * Zone-2 workspace-switcher footer, shared by the personal Sidebar and the
 * project-context ProjectsSidebar so both render the same control. Clicking
 * cycles to the next workspace (Wave 1 stub behavior).
 */
import { ChevronsUpDown } from 'lucide-react';

import { useWorkspaceStore } from '../../store/workspaceStore';

export function WorkspaceSwitcher() {
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);

  return (
    <button
      title="Switch workspace"
      onClick={() => {
        const idx = workspaces.findIndex((w) => w.id === activeWorkspaceId);
        const next = workspaces[(idx + 1) % Math.max(workspaces.length, 1)];
        if (next) setActiveWorkspace(next.id);
      }}
      className="flex h-11 shrink-0 items-center gap-2 border-t border-border px-4 text-left text-xs text-muted hover:bg-surface-hover"
    >
      <span className="h-2 w-2 rounded-full bg-accent" />
      <span className="min-w-0 flex-1 truncate">{activeWs?.name ?? 'No workspace'}</span>
      <ChevronsUpDown size={14} />
    </button>
  );
}
