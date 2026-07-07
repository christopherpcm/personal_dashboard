import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { connectEvents } from '../lib/sse/events';

/**
 * SSE → TanStack Query bridge (plan.md §11): subscribes to the task-domain
 * event types and invalidates only the query keys each one can affect.
 * `event: reset` (handled inside connectEvents) still invalidates everything.
 */
export function useLiveInvalidation(enabled: boolean): void {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const conn = connectEvents({ queryClient: qc });
    const unsubs: (() => void)[] = [];

    const invalidate = (...keys: unknown[][]) => {
      for (const key of keys) void qc.invalidateQueries({ queryKey: key });
    };

    const on = (types: string[], handler: (entityId: string | null) => void) => {
      for (const type of types) {
        unsubs.push(
          conn.subscribe(type, (data) => {
            const entityId =
              data && typeof data === 'object' && 'entityId' in data
                ? String((data as { entityId: unknown }).entityId)
                : null;
            handler(entityId);
          }),
        );
      }
    };

    on(['task.created', 'task.deleted'], () => {
      invalidate(['tasks'], ['sidebarCounts']);
    });
    on(['task.updated'], (id) => {
      invalidate(['tasks'], ['sidebarCounts'], id ? ['task', id] : ['task']);
    });
    on(['list.created', 'list.updated', 'list.deleted'], () => {
      // list rename/color changes task-row meta; delete trashes its tasks
      invalidate(['lists'], ['tasks'], ['sidebarCounts']);
    });
    on(['folder.created', 'folder.updated', 'folder.deleted'], () => {
      invalidate(['folders'], ['lists']);
    });
    on(['tag.created', 'tag.updated', 'tag.deleted'], () => {
      invalidate(['tags'], ['tasks'], ['task'], ['sidebarCounts']);
    });
    on(['filter.created', 'filter.updated', 'filter.deleted'], () => {
      invalidate(['filters'], ['tasks']);
    });
    on(['notification.created'], () => {
      // live unread badge + bell panel (features/notifications)
      invalidate(['notifications']);
    });

    return () => {
      for (const unsub of unsubs) unsub();
      conn.close();
    };
  }, [enabled, qc]);
}
