import {
  BarChart3,
  Briefcase,
  CalendarDays,
  CheckSquare,
  Inbox as InboxIcon,
  List as ListIcon,
  Sun,
  Trash2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useSidebarCounts } from '../../data/hooks';
import { SidebarProjects } from '../../features/projects/components/SidebarProjects';
import { SidebarFilters } from './SidebarFilters';
import { SidebarLists } from './SidebarLists';
import { SidebarTags } from './SidebarTags';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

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

/** Zone 2 — list sidebar (~280px). */
export function Sidebar() {
  const { data: counts } = useSidebarCounts();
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
        <Row
          to="/mywork"
          icon={<Briefcase size={17} />}
          label="My Work"
          count={counts?.mywork ?? 0}
        />

        <div className="mx-2.5 my-3 border-t border-border" />

        {/* Lists (folders + CRUD live in SidebarLists) */}
        <SidebarLists />

        {/* Projects — real /v1/projects list + create dialog (own component) */}
        <SidebarProjects />

        {/* Filters (saved custom smart lists) */}
        <SidebarFilters />

        {/* Tags (nested, CRUD) */}
        <SidebarTags />

        <div className="mx-2.5 my-3 border-t border-border" />

        <Row to="/completed" icon={<CheckSquare size={17} />} label="Completed" />
        <Row to="/trash" icon={<Trash2 size={17} />} label="Trash" />
        <Row to="/stats" icon={<BarChart3 size={17} />} label="Statistics" />
        {/* unused day number keeps parity with TickTick's dated Today icon */}
        <span className="hidden">{dayOfMonth}</span>
      </div>

      <WorkspaceSwitcher />
    </aside>
  );
}
