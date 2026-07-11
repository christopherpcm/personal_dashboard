/**
 * "My Work" page (route /mywork) — Asana-style cross-project view. Renders the
 * four-zone shell itself (rail | sidebar | main | detail) like ProjectPage,
 * since the shared MainView switches on a fixed set of personal view kinds
 * owned by a sibling wave. Groups by Overdue/Today/Tomorrow/Upcoming/No Date.
 */
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useMemo } from 'react';

import { useAuth } from '../../auth/AuthContext';
import { DetailPanel } from '../../components/detail/DetailPanel';
import { OfflineBanner } from '../../components/OfflineBanner';
import { TaskGroup } from '../../components/main/TaskGroup';
import { Watermark } from '../../components/main/Watermark';
import { IconRail } from '../../components/rail/IconRail';
import { Sidebar } from '../../components/sidebar/Sidebar';
import { useLists, useMyWork, useProjects } from '../../data/hooks';
import { useLiveInvalidation } from '../../data/useLiveInvalidation';
import { useUiStore } from '../../store/uiStore';
import { buildMyWorkGroups } from './myWorkGroups';

const VIEW_ID = 'mywork';

function MyWorkMain() {
  const { data: tasks, isLoading } = useMyWork();
  const { data: lists } = useLists();
  const { data: projects } = useProjects();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  const groups = useMemo(() => buildMyWorkGroups(tasks ?? []), [tasks]);
  const isEmpty = !isLoading && groups.every((g) => g.tasks.length === 0);

  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col bg-canvas">
      <header className="flex h-14 shrink-0 items-center gap-3 px-5">
        <button
          onClick={toggleSidebar}
          className="text-muted hover:text-text"
          aria-label={sidebarCollapsed ? 'Show sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Show sidebar' : 'Collapse sidebar'}
        >
          {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
        <h1 className="text-lg font-semibold text-text">My Work</h1>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        {groups.map((g) => (
          <TaskGroup
            key={g.id}
            group={g}
            viewId={VIEW_ID}
            lists={lists ?? []}
            projects={projects ?? []}
          />
        ))}
        {isEmpty && (
          <div className="flex h-64 flex-col items-center justify-center gap-3">
            <Watermark />
            <p className="text-sm text-faint">Nothing assigned or due — you’re all caught up.</p>
          </div>
        )}
      </div>
    </main>
  );
}

export function MyWorkPage() {
  const { offline } = useAuth();
  useLiveInvalidation(!offline);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        {!sidebarCollapsed && <Sidebar />}
        <MyWorkMain />
        {/* Only takes width when a task is open (X / re-click / Esc collapses). */}
        {selectedTaskId && <DetailPanel />}
      </div>
    </div>
  );
}
