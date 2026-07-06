import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import type { TaskView } from '../../data/types';
import { connectEvents } from '../../lib/sse/events';
import { DetailPanel } from '../detail/DetailPanel';
import { MainView } from '../main/MainView';
import { OfflineBanner } from '../OfflineBanner';
import { IconRail } from '../rail/IconRail';
import { Sidebar } from '../sidebar/Sidebar';

/** Four-zone TickTick layout: rail | sidebar | main | detail. */
export function AppShell({ viewKind }: { viewKind: TaskView['kind'] }) {
  const params = useParams();
  const { offline } = useAuth();
  const queryClient = useQueryClient();

  // SSE lifecycle — resilient to a missing backend (capped quiet retries),
  // so we connect whenever the shell is mounted and online.
  useEffect(() => {
    if (offline) return;
    const conn = connectEvents({ queryClient });
    return () => conn.close();
  }, [offline, queryClient]);

  const view: TaskView =
    viewKind === 'list'
      ? { kind: 'list', listId: params.listId ?? '' }
      : viewKind === 'project'
        ? { kind: 'project', projectId: params.projectId ?? '' }
        : ({ kind: viewKind } as TaskView);

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        <Sidebar />
        <MainView view={view} />
        <DetailPanel />
      </div>
    </div>
  );
}
