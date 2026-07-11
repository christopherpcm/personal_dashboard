/**
 * Project-context zone-2 sidebar (Item C). Rendered on /projects and
 * /project/:id INSTEAD of the personal Sidebar so those surfaces show only
 * project context — no Today/Inbox/Lists/Tags/My Work. Content: an Overview
 * row, the caller's projects (color dot + key + name, active highlight for the
 * open project), a gated "+ New project", and the shared workspace switcher.
 */
import { LayoutGrid, Plus } from 'lucide-react';
import { useState } from 'react';
import { NavLink } from 'react-router-dom';

import { WorkspaceSwitcher } from '../../../components/sidebar/WorkspaceSwitcher';
import { useProjectList, useWorkspaceRole } from '../hooks';
import type { Role } from '../permissions';
import { canCreateProject } from '../permissions';
import { CreateProjectDialog } from './SidebarProjects';

const rowClass = (isActive: boolean): string =>
  `group flex h-9 items-center gap-2.5 rounded px-2.5 text-sm ${
    isActive ? 'bg-selected text-text' : 'text-text hover:bg-surface-hover'
  }`;

export function ProjectsSidebar() {
  const { data: projects } = useProjectList();
  const role = useWorkspaceRole() as Role | undefined;
  const mayCreate = canCreateProject(role);
  const [dialogOpen, setDialogOpen] = useState(false);

  const list = projects ?? [];

  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col bg-sidebar">
      <div className="flex-1 overflow-y-auto px-3 py-3">
        <NavLink to="/projects" end className={({ isActive }) => rowClass(isActive)}>
          <span className="text-muted">
            <LayoutGrid size={17} />
          </span>
          <span className="min-w-0 flex-1 truncate">Overview</span>
        </NavLink>

        <div className="mt-4 flex h-7 items-center px-2.5 text-xs font-medium text-muted">
          <span className="flex-1">Projects</span>
          {mayCreate && (
            <button
              aria-label="New project"
              title="New project"
              onClick={() => setDialogOpen(true)}
              className="text-faint transition-colors hover:text-text"
            >
              <Plus size={15} />
            </button>
          )}
        </div>

        {list.length === 0 ? (
          <div className="mx-1 rounded bg-surface px-3 py-3 text-xs leading-relaxed text-faint">
            {mayCreate
              ? 'No projects yet. Create one to get started.'
              : 'Projects you are a member of will appear here.'}
          </div>
        ) : (
          list.map((p) => (
            <NavLink
              key={p.id}
              to={`/project/${p.id}`}
              className={({ isActive }) => rowClass(isActive)}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: p.color ?? 'var(--text-faint)' }}
              />
              <span
                className="inline-flex h-5 shrink-0 items-center rounded px-1 text-[10px] font-semibold text-white"
                style={{ background: p.color ?? 'var(--accent)' }}
              >
                {p.key}
              </span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
            </NavLink>
          ))
        )}
      </div>

      <WorkspaceSwitcher />

      {dialogOpen && <CreateProjectDialog onClose={() => setDialogOpen(false)} />}
    </aside>
  );
}
