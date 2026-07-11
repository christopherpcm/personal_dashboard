import { useParams } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import type { TaskView } from '../../data/types';
import { useLiveInvalidation } from '../../data/useLiveInvalidation';
import { ToastHost } from '../../features/listux/ToastHost';
import { useUiStore } from '../../store/uiStore';
import { DetailPanel } from '../detail/DetailPanel';
import { MainView } from '../main/MainView';
import { OfflineBanner } from '../OfflineBanner';
import { IconRail } from '../rail/IconRail';
import { Sidebar } from '../sidebar/Sidebar';

/** Four-zone TickTick layout: rail | sidebar | main | detail. */
export function AppShell({ viewKind }: { viewKind: TaskView['kind'] }) {
  const params = useParams();
  const { offline } = useAuth();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const selectedTaskId = useUiStore((s) => s.selectedTaskId);

  // SSE lifecycle — targeted TanStack Query invalidation per event type;
  // resilient to a missing backend (capped quiet retries inside).
  useLiveInvalidation(!offline);

  const view: TaskView =
    viewKind === 'list'
      ? { kind: 'list', listId: params.listId ?? '' }
      : viewKind === 'project'
        ? { kind: 'project', projectId: params.projectId ?? '' }
        : viewKind === 'tag'
          ? { kind: 'tag', tagId: params.tagId ?? '' }
          : viewKind === 'filter'
            ? { kind: 'filter', filterId: params.filterId ?? '' }
            : ({ kind: viewKind } as TaskView);

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        {!sidebarCollapsed && <Sidebar />}
        <MainView view={view} />
        {/* Detail panel only takes width when a task is open (click again, X,
            or Esc collapses it) — the main column gets the full canvas otherwise. */}
        {selectedTaskId && <DetailPanel />}
      </div>
      {/* Bottom-center undo/notification toasts (list-UX bundle). */}
      <ToastHost />
    </div>
  );
}
