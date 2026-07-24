import { useParams } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import type { TaskView } from '../../data/types';
import { useLiveInvalidation } from '../../data/useLiveInvalidation';
import { MainView } from '../main/MainView';
import { ResponsiveShell } from './ResponsiveShell';

/**
 * Task-view route wrapper: resolves the route params into a `TaskView` and
 * renders it inside the shared {@link ResponsiveShell} (which owns the
 * rail/sidebar/detail zones). On desktop this is byte-for-byte the old
 * four-zone layout.
 */
export function AppShell({ viewKind }: { viewKind: TaskView['kind'] }) {
  const params = useParams();
  const { offline } = useAuth();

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
    <ResponsiveShell>
      <MainView view={view} />
    </ResponsiveShell>
  );
}
