/**
 * BoardTaskPanel (plan.md §7.4/§7.5) — the OWN slide-in panel for board/backlog
 * cards (DetailPanel.tsx is untouched — a sibling wave owns it). Edits title,
 * description, status, estimate points, and assignee; shows the comments thread
 * with @mention autocomplete over project members.
 *
 * All mutations go through the /v1/projects task + comment endpoints; edits are
 * gated by canEditTask and comment by canComment (backend is authoritative and
 * its errors surface inline).
 */
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { ApiError } from '../../../lib/api/client';
import { CopyLinkButton } from '../../tasklinks/CopyLinkButton';
import {
  useAssignProjectTask,
  useComments,
  useCreateComment,
  useProjectTask,
  useUpdateProjectTask,
} from '../hooks';
import type { ProjectPermCtx, TaskPermCtx } from '../permissions';
import { canAssign, canComment, canEditTask } from '../permissions';
import type { ProjectMember, ProjectTaskStatus } from '../types';
import { STATUS_LABELS, memberLabel } from '../types';
import { AssigneePicker } from './AssigneePicker';
import { CommentComposer } from './CommentComposer';
import { PointsEditor } from './PointsEditor';
import { PRIORITY_LABEL } from './ui';

const STATUS_ORDER: ProjectTaskStatus[] = ['open', 'in_progress', 'review', 'done', 'wontdo'];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-5 py-2.5">
      <span className="w-20 shrink-0 text-xs font-medium text-muted">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function BoardTaskPanel({
  projectId,
  taskId,
  members,
  perm,
  currentUserId,
  onClose,
}: {
  projectId: string;
  taskId: string;
  members: ProjectMember[];
  perm: ProjectPermCtx;
  currentUserId: string | undefined;
  onClose: () => void;
}) {
  const { data: task, isLoading } = useProjectTask(projectId, taskId);
  const { data: comments } = useComments(taskId);
  const update = useUpdateProjectTask(projectId);
  const assign = useAssignProjectTask(projectId);
  const createComment = useCreateComment(taskId);

  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);

  // Sync local editable fields when the task (re)loads.
  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDesc(task.descriptionMd ?? '');
    }
  }, [task?.id, task?.title, task?.descriptionMd]);

  const taskCtx: TaskPermCtx | null = task
    ? {
        role: perm.role,
        isLead: perm.isLead,
        isMember: perm.isMember,
        isAssignee: currentUserId != null && task.assigneeId === currentUserId,
        isCreator: currentUserId != null && task.createdBy === currentUserId,
      }
    : null;
  const mayEdit = taskCtx ? canEditTask(taskCtx) : false;
  const mayAssign = canAssign(perm);
  const mayComment = canComment(perm);

  const commitTitle = () => {
    const t = title.trim();
    if (task && t && t !== task.title) update.mutate({ taskId, patch: { title: t } });
    else if (task) setTitle(task.title);
  };
  const commitDesc = () => {
    if (task && desc !== (task.descriptionMd ?? '')) {
      update.mutate({ taskId, patch: { descriptionMd: desc === '' ? null : desc } });
    }
  };

  return (
    <aside className="flex h-full w-[380px] shrink-0 animate-[slidein_.15s_ease-out] flex-col border-l border-border bg-surface">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
        <span className="text-xs text-muted">Task</span>
        <div className="flex items-center gap-3 text-muted">
          <CopyLinkButton taskId={taskId} className="text-muted hover:text-text" />
          <button aria-label="Close panel" onClick={onClose} className="hover:text-text">
            <X size={16} />
          </button>
        </div>
      </div>

      {isLoading || !task ? (
        <div className="flex flex-1 items-center justify-center text-sm text-faint">
          {isLoading ? 'Loading…' : 'Task not found'}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {/* Title + description */}
          <div className="px-5 py-4">
            <textarea
              value={title}
              disabled={!mayEdit}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.target as HTMLTextAreaElement).blur();
                }
              }}
              rows={1}
              className="w-full resize-none rounded bg-transparent text-[15px] font-medium text-text outline-none focus:bg-canvas focus:px-2 focus:py-1 disabled:cursor-default"
            />
            <textarea
              value={desc}
              disabled={!mayEdit}
              onChange={(e) => setDesc(e.target.value)}
              onBlur={commitDesc}
              placeholder={mayEdit ? 'Add a description…' : 'No description'}
              className="mt-2 min-h-16 w-full resize-y rounded bg-transparent text-sm text-muted outline-none placeholder:text-faint focus:bg-canvas focus:px-2 focus:py-1 disabled:cursor-default"
            />
          </div>

          {/* Fields */}
          <div className="border-t border-border py-1">
            <Row label="Status">
              <select
                value={task.status}
                disabled={!mayEdit}
                onChange={(e) =>
                  update.mutate({ taskId, patch: { status: e.target.value as ProjectTaskStatus } })
                }
                className="rounded border border-border bg-canvas px-2 py-1 text-sm text-text outline-none focus:border-accent disabled:opacity-60"
              >
                {STATUS_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Assignee">
              <div className="flex items-center gap-2">
                <AssigneePicker
                  members={members}
                  assigneeId={task.assigneeId}
                  disabled={!mayAssign}
                  onChange={(id) => assign.mutate({ taskId, assigneeId: id })}
                  size={22}
                />
                <span className="text-sm text-muted">
                  {task.assigneeId
                    ? (members.find((m) => m.userId === task.assigneeId)
                        ? memberLabel(members.find((m) => m.userId === task.assigneeId)!)
                        : 'Assigned')
                    : 'Unassigned'}
                </span>
              </div>
            </Row>
            <Row label="Points">
              <PointsEditor
                value={task.estimatePoints}
                disabled={!mayEdit}
                onChange={(points) => update.mutate({ taskId, patch: { estimatePoints: points } })}
              />
            </Row>
            <Row label="Priority">
              <span className="text-sm text-text">{PRIORITY_LABEL[task.priority]}</span>
            </Row>
          </div>

          {/* Comments */}
          <div className="border-t border-border px-5 py-4">
            <h3 className="mb-3 text-xs font-medium text-muted">
              Comments {comments && comments.length > 0 ? `(${comments.length})` : ''}
            </h3>
            <div className="mb-3 flex flex-col gap-3">
              {(comments ?? []).length === 0 && (
                <p className="text-xs text-faint">No comments yet.</p>
              )}
              {(comments ?? []).map((c) => (
                <div key={c.id} className="text-sm">
                  <div className="mb-0.5 flex items-baseline gap-2">
                    <span className="font-medium text-text">
                      {c.authorName ?? c.authorEmail ?? 'Someone'}
                    </span>
                    <span className="text-xs text-faint">{timeAgo(c.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-muted">{c.bodyMd}</p>
                </div>
              ))}
            </div>
            <CommentComposer
              members={members}
              disabled={!mayComment}
              pending={createComment.isPending}
              onSubmit={(bodyMd) => {
                setCommentError(null);
                createComment.mutate(bodyMd, {
                  onError: (err) =>
                    setCommentError(
                      err instanceof ApiError ? err.message : 'Could not post comment',
                    ),
                });
              }}
            />
            {commentError && <p className="mt-1 text-xs text-danger">{commentError}</p>}
          </div>
        </div>
      )}
    </aside>
  );
}
