import {
  CalendarDays,
  CheckSquare,
  ChevronsUpDown,
  Inbox as InboxIcon,
  List as ListIcon,
  Sun,
  Trash2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useLists, useProjects, useSidebarCounts } from '../../data/hooks';
import { useWorkspaceStore } from '../../store/workspaceStore';

function Row({
  to,
  icon,
  label,
  count,
  colorDot,
  dimmed,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  count?: number;
  colorDot?: string;
  dimmed?: boolean;
}) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `group flex h-9 items-center gap-2.5 rounded px-2.5 text-sm ${
          isActive ? 'bg-selected text-text' : 'text-text hover:bg-surface-hover'
        } ${dimmed ? 'text-muted' : ''}`
      }
    >
      <span className="text-muted">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {colorDot && <span className="h-2 w-2 rounded-full" style={{ background: colorDot }} />}
      {count !== undefined && count > 0 && <span className="text-xs text-faint">{count}</span>}
    </NavLink>
  );
}

function SectionHeader({ label }: { label: string }) {
  return (
    <div className="mt-4 flex h-7 items-center px-2.5 text-xs font-medium text-muted">{label}</div>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <div className="mx-1 rounded bg-surface px-3 py-3 text-xs leading-relaxed text-faint">
      {text}
    </div>
  );
}

/** Zone 2 — list sidebar (~280px). */
export function Sidebar() {
  const { data: lists } = useLists();
  const { data: projects } = useProjects();
  const { data: counts } = useSidebarCounts();
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const userLists = (lists ?? []).filter((l) => !l.isInbox);
  const dayOfMonth = new Date().getDate();

  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col bg-sidebar">
      <div className="flex-1 overflow-y-auto px-3 py-3">
        {/* Smart lists */}
        <Row
          to="/today"
          icon={<Sun size={17} />}
          label="Today"
          count={counts?.today ?? 0}
        />
        <Row
          to="/next7"
          icon={<CalendarDays size={17} />}
          label="Next 7 Days"
          count={counts?.next7 ?? 0}
        />
        <Row
          to="/inbox"
          icon={<InboxIcon size={17} />}
          label="Inbox"
          count={counts?.inbox ?? 0}
        />

        <div className="mx-2.5 my-3 border-t border-border" />

        {/* Lists */}
        <SectionHeader label="Lists" />
        {userLists.map((l) => (
          <Row
            key={l.id}
            to={`/list/${l.id}`}
            icon={<ListIcon size={17} />}
            label={l.name}
            colorDot={l.color}
            count={counts?.perList[l.id] ?? 0}
          />
        ))}

        {/* Projects — our addition, below Lists */}
        <SectionHeader label="Projects" />
        {(projects ?? []).map((p) => (
          <Row
            key={p.id}
            to={`/project/${p.id}`}
            icon={<ListIcon size={17} />}
            label={p.name}
            colorDot={p.color}
            count={counts?.perProject[p.id] ?? 0}
          />
        ))}

        {/* Filters */}
        <SectionHeader label="Filters" />
        <EmptyHint text="Display tasks filtered by list, date, priority, tag, and more" />

        {/* Tags */}
        <SectionHeader label="Tags" />
        <EmptyHint text={'Categorize your tasks with tags. Quickly select a tag by typing "#" when adding a task'} />

        <div className="mx-2.5 my-3 border-t border-border" />

        <Row to="/completed" icon={<CheckSquare size={17} />} label="Completed" />
        <Row to="/trash" icon={<Trash2 size={17} />} label="Trash" />
        {/* unused day number keeps parity with TickTick's dated Today icon */}
        <span className="hidden">{dayOfMonth}</span>
      </div>

      {/* Workspace switcher stub (Wave 1 makes this a real menu) */}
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
    </aside>
  );
}
