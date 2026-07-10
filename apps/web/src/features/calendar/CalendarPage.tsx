/**
 * Full-page Calendar (route /calendar, fix #1). Renders the four-zone TickTick
 * shell (rail | sidebar | calendar main | task detail) and drops the existing
 * CalendarView in full-height. Month/Week/Day/Agenda switching and click-to-
 * open-task come from CalendarView; clicking an entry selects the task, which
 * opens the shared DetailPanel. Respects the sidebar-collapse toggle (fix #2).
 */
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

import { useAuth } from '../../auth/AuthContext';
import { DetailPanel } from '../../components/detail/DetailPanel';
import { OfflineBanner } from '../../components/OfflineBanner';
import { IconRail } from '../../components/rail/IconRail';
import { Sidebar } from '../../components/sidebar/Sidebar';
import { useLists } from '../../data/hooks';
import { useUiStore } from '../../store/uiStore';
import { CalendarView } from '../views/CalendarView';

export function CalendarPage() {
  const { offline } = useAuth();
  const { data: lists } = useLists();
  const selectTask = useUiStore((s) => s.selectTask);
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        {!sidebarCollapsed && <Sidebar />}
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
            <h1 className="text-lg font-semibold text-text">Calendar</h1>
          </header>
          <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">
            <CalendarView lists={lists ?? []} onOpenTask={selectTask} />
          </div>
        </main>
        {/* Detail panel only occupies width when a task is open — otherwise the
            calendar gets the full canvas (no idle watermark hogging ~40%). */}
        {selectedTaskId && <DetailPanel />}
      </div>
    </div>
  );
}
