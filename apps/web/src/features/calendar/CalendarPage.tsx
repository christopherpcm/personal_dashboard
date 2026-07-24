/**
 * Full-page Calendar (route /calendar, fix #1). Renders the four-zone TickTick
 * shell (rail | sidebar | calendar main | task detail) and drops the existing
 * CalendarView in full-height. Month/Week/Day/Agenda switching and click-to-
 * open-task come from CalendarView; clicking an entry selects the task, which
 * opens the shared DetailPanel. Respects the sidebar-collapse toggle (fix #2).
 */
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

import { ResponsiveShell } from '../../components/layout/ResponsiveShell';
import { useLists } from '../../data/hooks';
import { useUiStore } from '../../store/uiStore';
import { CalendarView } from '../views/CalendarView';

export function CalendarPage() {
  const { data: lists } = useLists();
  const selectTask = useUiStore((s) => s.selectTask);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  return (
    <ResponsiveShell>
      <main className="relative flex h-full min-w-0 flex-1 flex-col bg-canvas">
        <header className="flex h-14 shrink-0 items-center gap-3 px-5">
          <button
            onClick={toggleSidebar}
            // Sidebar collapse only exists on the desktop tier; phone/tablet use the
            // NavDrawer, where this toggle would be a no-op that still mutates the
            // persisted desktop preference.
            className="hidden text-muted hover:text-text lg:block"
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
    </ResponsiveShell>
  );
}
