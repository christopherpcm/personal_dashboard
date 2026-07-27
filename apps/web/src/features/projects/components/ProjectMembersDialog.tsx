/**
 * Manage a project's members: shows current members (with remove) and, for
 * users who can manage the project, the workspace members not yet on the
 * project (with add). Candidates come from GET /v1/projects/:id/members/
 * candidates — i.e. workspace members. To grow that pool you invite people to
 * the WORKSPACE first (Settings → Members), then add them here.
 */
import { Crown, Trash2, UserPlus } from 'lucide-react';

import {
  useMemberCandidates,
  useProject,
  useProjectMembersMutations,
  useUpdateProject,
} from '../hooks';
import { GhostButton, Modal } from './ui';

function label(displayName: string | null, email: string): string {
  return displayName?.trim() || email;
}

export function ProjectMembersDialog({
  projectId,
  canManage,
  isGlobalAdmin,
  onClose,
}: {
  projectId: string;
  canManage: boolean;
  /** Only a global_admin may remove the project's lead directly. */
  isGlobalAdmin: boolean;
  onClose: () => void;
}) {
  const { data } = useProject(projectId);
  const members = data?.members ?? [];
  const { data: candidates } = useMemberCandidates(projectId, canManage);
  const { add, remove } = useProjectMembersMutations(projectId);
  // "Make lead" is a project edit (`project.edit`) — same right as managing
  // members, which `canManage` already carries (lead | global_admin).
  const updateProject = useUpdateProject(projectId);
  const makeLead = (userId: string, name: string) => {
    if (
      !window.confirm(
        `Make ${name} the lead of this project?\n\nThe current lead stays a project member.`,
      )
    )
      return;
    updateProject.mutate({ leadUserId: userId });
  };

  return (
    <Modal
      title="Project members"
      onClose={onClose}
      footer={<GhostButton onClick={onClose}>Done</GhostButton>}
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">
            Members ({members.length})
          </p>
          <div className="space-y-1">
            {members.map((m) => (
              <div
                key={m.userId}
                className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-surface-hover"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
                  {label(m.displayName, m.email)[0]?.toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-text">{label(m.displayName, m.email)}</p>
                  <p className="truncate text-xs text-muted">{m.email}</p>
                </div>
                {m.isLead ? (
                  <span className="flex items-center gap-2">
                    <span className="flex items-center gap-1 text-xs text-warning" title="Project lead">
                      <Crown size={13} /> Lead
                    </span>
                    {isGlobalAdmin && (
                      <button
                        title="Remove lead from project"
                        aria-label={`Remove ${label(m.displayName, m.email)} (project lead)`}
                        disabled={remove.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Remove ${label(m.displayName, m.email)} as project lead? The project will have no lead until you assign a new one.`,
                            )
                          ) {
                            remove.mutate(m.userId);
                          }
                        }}
                        className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </span>
                ) : (
                  canManage && (
                    <span className="flex items-center gap-1">
                      <button
                        title="Make project lead"
                        aria-label={`Make ${label(m.displayName, m.email)} project lead`}
                        disabled={updateProject.isPending}
                        onClick={() => makeLead(m.userId, label(m.displayName, m.email))}
                        className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs text-muted hover:bg-surface-hover hover:text-warning disabled:opacity-50"
                      >
                        <Crown size={13} /> Make lead
                      </button>
                      <button
                        title="Remove from project"
                        aria-label={`Remove ${label(m.displayName, m.email)}`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(m.userId)}
                        className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    </span>
                  )
                )}
              </div>
            ))}
          </div>
        </div>

        {canManage && (
          <div>
            <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">
              Add workspace members
            </p>
            {(candidates ?? []).length === 0 ? (
              <p className="rounded bg-surface px-3 py-3 text-xs leading-relaxed text-faint">
                Everyone in this workspace is already on the project. To add new people, invite them
                to the workspace first in Settings → Members.
              </p>
            ) : (
              <div className="space-y-1">
                {(candidates ?? []).map((c) => (
                  <div
                    key={c.userId}
                    className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-surface-hover"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold text-muted">
                      {label(c.displayName, c.email)[0]?.toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-text">{label(c.displayName, c.email)}</p>
                      <p className="truncate text-xs text-muted">{c.email}</p>
                    </div>
                    <button
                      title="Add to project"
                      aria-label={`Add ${label(c.displayName, c.email)}`}
                      disabled={add.isPending}
                      onClick={() => add.mutate(c.userId)}
                      className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs text-accent hover:bg-surface-hover disabled:opacity-50"
                    >
                      <UserPlus size={13} /> Add
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
