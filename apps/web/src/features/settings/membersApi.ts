/**
 * Workspace member/invite API (admin only). Invites are matched by email at the
 * invited person's next login (plan.md §5) — no Cognito admin calls. The path
 * workspace id must equal the active workspace (the client injects the same id
 * as X-Workspace-Id), so these always target the current workspace.
 */
import { apiFetch } from '../../lib/api/client';

export type WorkspaceRole = 'member' | 'project_admin' | 'global_admin';

export interface WorkspaceMember {
  userId: string;
  email: string;
  displayName: string | null;
  role: WorkspaceRole;
  joinedAt: string;
}

export function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  return apiFetch<{ members: WorkspaceMember[] }>(`/v1/workspaces/${workspaceId}/members`).then(
    (r) => r.members,
  );
}

export function inviteToWorkspace(
  workspaceId: string,
  email: string,
  role: WorkspaceRole,
): Promise<void> {
  return apiFetch(`/v1/workspaces/${workspaceId}/invites`, {
    method: 'POST',
    body: { email, role },
  });
}

export function changeMemberRole(
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  return apiFetch(`/v1/workspaces/${workspaceId}/members/${userId}`, {
    method: 'PATCH',
    body: { role },
  });
}
