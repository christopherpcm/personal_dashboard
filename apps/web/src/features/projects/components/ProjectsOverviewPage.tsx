/**
 * Projects overview (route /projects) — a responsive card grid of every
 * project the caller can see, backed by ONE query (GET /v1/projects/overview).
 * Each card shows the color chip + key badge + name, the lead, member avatars
 * (up to 4 + overflow), the active sprint with its date range, and a done/total
 * progress readout for that sprint. Clicking a card opens /project/:id.
 *
 * Renders the four-zone shell (rail | sidebar | main) like CalendarPage. The
 * sidebar Projects quick-links stay as-is; this is the richer landing surface.
 */
import { FolderKanban, PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from '../../../auth/AuthContext';
import { OfflineBanner } from '../../../components/OfflineBanner';
import { IconRail } from '../../../components/rail/IconRail';
import { Sidebar } from '../../../components/sidebar/Sidebar';
import { useUiStore } from '../../../store/uiStore';
import { useProjectsOverview, useWorkspaceRole } from '../hooks';
import type { Role } from '../permissions';
import { canCreateProject } from '../permissions';
import type { ProjectOverviewCard } from '../types';
import { CreateProjectDialog } from './SidebarProjects';
import { Avatar } from './ui';

/** "1 Jan – 14 Jan" from date-only sprint bounds (parsed as local days). */
function sprintRange(startDate: string | null, endDate: string | null): string | null {
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  if (startDate && endDate) return `${fmt(startDate)} – ${fmt(endDate)}`;
  if (startDate) return `from ${fmt(startDate)}`;
  if (endDate) return `until ${fmt(endDate)}`;
  return null;
}

function MemberAvatars({ members }: { members: ProjectOverviewCard['members'] }) {
  if (members.length === 0) return null;
  const shown = members.slice(0, 4);
  const overflow = members.length - shown.length;
  return (
    <div className="flex items-center">
      {shown.map((m, i) => (
        <span key={m.userId} className={i === 0 ? '' : '-ml-1.5'}>
          <Avatar user={m} size={22} />
        </span>
      ))}
      {overflow > 0 && (
        <span className="-ml-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full border border-border bg-surface px-1 text-[10px] font-medium text-muted">
          +{overflow}
        </span>
      )}
    </div>
  );
}

function ProjectCard({ card, onOpen }: { card: ProjectOverviewCard; onOpen: () => void }) {
  const lead = card.members.find((m) => m.userId === card.leadUserId) ?? null;
  const pct = card.totalCount > 0 ? Math.round((card.doneCount / card.totalCount) * 100) : 0;
  const range = card.activeSprint
    ? sprintRange(card.activeSprint.startDate, card.activeSprint.endDate)
    : null;

  return (
    <button
      onClick={onOpen}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:border-accent hover:bg-surface-hover"
    >
      <div className="flex items-center gap-2">
        <span
          className="h-3 w-3 shrink-0 rounded-full"
          style={{ background: card.color ?? 'var(--accent)' }}
        />
        <span
          className="inline-flex h-5 items-center rounded px-1.5 text-[11px] font-semibold text-white"
          style={{ background: card.color ?? 'var(--accent)' }}
        >
          {card.key}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-text">{card.name}</span>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-muted">
          {lead ? `Lead: ${lead.displayName ?? lead.email}` : 'No lead'}
        </span>
        <MemberAvatars members={card.members} />
      </div>

      {card.activeSprint ? (
        <div className="rounded-md bg-canvas px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-medium text-text">
              {card.activeSprint.name}
            </span>
            {range && <span className="shrink-0 text-[11px] text-faint">{range}</span>}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-hover">
              <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
            <span className="shrink-0 text-[11px] text-muted">
              {card.doneCount}/{card.totalCount} done
            </span>
          </div>
        </div>
      ) : (
        <div className="rounded-md bg-canvas px-3 py-2 text-xs text-faint">No active sprint</div>
      )}
    </button>
  );
}

function OverviewGrid() {
  const navigate = useNavigate();
  const { data: cards, isLoading } = useProjectsOverview();
  const role = useWorkspaceRole() as Role | undefined;
  const mayCreate = canCreateProject(role);
  const [dialogOpen, setDialogOpen] = useState(false);

  if (isLoading && !cards) {
    return <p className="px-1 py-6 text-sm text-faint">Loading projects…</p>;
  }

  const list = cards ?? [];

  if (list.length === 0) {
    return (
      <>
        <div className="mx-auto mt-16 max-w-md rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <FolderKanban size={28} className="mx-auto text-faint" />
          <p className="mt-3 text-sm font-medium text-text">No projects yet</p>
          <p className="mt-1 text-xs text-muted">
            {mayCreate
              ? 'Group team tasks into sprints. Create a project to get started.'
              : "Projects you're added to will appear here."}
          </p>
          {mayCreate && (
            <button
              onClick={() => setDialogOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-accent-hover"
            >
              <Plus size={15} /> New project
            </button>
          )}
        </div>
        {dialogOpen && <CreateProjectDialog onClose={() => setDialogOpen(false)} />}
      </>
    );
  }

  return (
    <>
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">
        {list.map((card) => (
          <ProjectCard key={card.id} card={card} onOpen={() => navigate(`/project/${card.id}`)} />
        ))}
        {mayCreate && (
          <button
            onClick={() => setDialogOpen(true)}
            className="flex min-h-[132px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm text-muted transition-colors hover:border-accent hover:text-text"
          >
            <Plus size={20} />
            New project
          </button>
        )}
      </div>
      {dialogOpen && <CreateProjectDialog onClose={() => setDialogOpen(false)} />}
    </>
  );
}

export function ProjectsOverviewPage() {
  const { offline } = useAuth();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        {!sidebarCollapsed && <Sidebar />}
        <main className="flex h-full min-w-0 flex-1 flex-col bg-canvas">
          <header className="flex h-14 shrink-0 items-center gap-3 px-5">
            <button
              onClick={toggleSidebar}
              className="text-muted hover:text-text"
              aria-label={sidebarCollapsed ? 'Show sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Show sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <h1 className="text-lg font-semibold text-text">Projects</h1>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
            <OverviewGrid />
          </div>
        </main>
      </div>
    </div>
  );
}
