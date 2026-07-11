import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { useLists, useTask } from '../../data/hooks';
import { useUiStore } from '../../store/uiStore';

/**
 * Route /task/:id — resolves a task via the API and redirects to the right
 * home view with the detail panel open:
 *   personal task  → its list view (or /inbox) + DetailPanel selection,
 *   project task   → /project/:projectId?task=:id (opens the board panel),
 *   gone/invisible → brief message, then /today (404-safe).
 */
export function TaskLinkRedirect() {
  const { id } = useParams();
  const navigate = useNavigate();
  const taskId = id ?? '';
  const { data: task, isPending } = useTask(taskId || null);
  const { data: lists } = useLists();
  const selectTask = useUiStore((s) => s.selectTask);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!taskId || isPending) return;
    if (!task) {
      setNotFound(true);
      const t = setTimeout(() => navigate('/today', { replace: true }), 1200);
      return () => clearTimeout(t);
    }
    if (task.projectId) {
      navigate(`/project/${task.projectId}?task=${task.id}`, { replace: true });
      return;
    }
    if (task.listId) {
      if (!lists) return; // wait so we can pick /inbox vs. /list/:id correctly
      // set (never toggle) the detail-panel selection before we land on the view
      if (useUiStore.getState().selectedTaskId !== task.id) selectTask(task.id);
      const list = lists.find((l) => l.id === task.listId);
      navigate(list?.isInbox ? '/inbox' : `/list/${task.listId}`, { replace: true });
      return;
    }
    navigate('/today', { replace: true });
  }, [taskId, task, isPending, lists, navigate, selectTask]);

  return (
    <div className="flex h-full items-center justify-center bg-canvas">
      <p className="text-sm text-faint">
        {notFound ? 'That task no longer exists — taking you home…' : 'Opening task…'}
      </p>
    </div>
  );
}
