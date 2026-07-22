/**
 * Settings → Members: list workspace members, change their role, and invite new
 * people by email. Visible to global_admin and project_admin (gated by the
 * caller); only global_admin can change roles or invite someone as
 * global_admin — `canManageRoles` controls that here, backend enforces both.
 * Inviting creates a pending invite that becomes a membership when that
 * person first signs in; once they've joined they can be added to individual
 * projects from a project's Members panel.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiError } from '../../lib/api/client';
import { useWorkspaceStore } from '../../store/workspaceStore';
import {
  changeMemberRole,
  inviteToWorkspace,
  listWorkspaceMembers,
  type WorkspaceRole,
} from './membersApi';

const ROLES: { id: WorkspaceRole; label: string }[] = [
  { id: 'member', label: 'Member' },
  { id: 'project_admin', label: 'Project Admin' },
  { id: 'global_admin', label: 'Global Admin' },
];

const selectClass =
  'h-8 rounded border border-border bg-canvas px-2 text-xs text-text focus:border-accent focus:outline-none';

export function WorkspaceMembers({ canManageRoles }: { canManageRoles: boolean }) {
  const workspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  // Project admins can invite + view, but only global admins may change
  // roles or hand out global_admin — the backend enforces both; this just
  // keeps the UI from offering controls that would fail.
  const inviteRoles = canManageRoles ? ROLES : ROLES.filter((r) => r.id !== 'global_admin');
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('member');
  const [msg, setMsg] = useState<string | null>(null);

  const membersQ = useQuery({
    queryKey: ['workspace-members', workspaceId],
    queryFn: () => listWorkspaceMembers(workspaceId as string),
    enabled: !!workspaceId,
  });

  const invite = useMutation({
    mutationFn: () => inviteToWorkspace(workspaceId as string, email.trim(), role),
    onSuccess: () => {
      setMsg(`Invited ${email.trim()} — they'll join when they first sign in.`);
      setEmail('');
      void qc.invalidateQueries({ queryKey: ['workspace-members', workspaceId] });
    },
    onError: (err) =>
      setMsg(err instanceof ApiError ? err.message : 'Could not send invite.'),
  });

  const roleChange = useMutation({
    mutationFn: (v: { userId: string; role: WorkspaceRole }) =>
      changeMemberRole(workspaceId as string, v.userId, v.role),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workspace-members', workspaceId] }),
    onError: (err) => setMsg(err instanceof ApiError ? err.message : 'Could not change role.'),
  });

  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const members = membersQ.data ?? [];

  return (
    <>
      {/* Invite */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="email"
          placeholder="teammate@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && validEmail && !invite.isPending) invite.mutate();
          }}
          aria-label="Invite email"
          className="h-8 min-w-52 flex-1 rounded border border-border bg-canvas px-2 text-sm text-text focus:border-accent focus:outline-none"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as WorkspaceRole)}
          aria-label="Invite role"
          className={selectClass}
        >
          {inviteRoles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => invite.mutate()}
          disabled={!validEmail || invite.isPending}
          className="h-8 rounded-md bg-accent px-3 text-xs font-medium text-white disabled:opacity-40"
        >
          {invite.isPending ? 'Inviting…' : 'Invite'}
        </button>
      </div>
      {msg && <p className="text-xs text-muted">{msg}</p>}

      {/* Members list */}
      <div className="mt-1 space-y-1">
        {membersQ.isLoading && <p className="text-xs text-faint">Loading members…</p>}
        {members.map((m) => (
          <div
            key={m.userId}
            className="flex items-center gap-3 rounded px-2 py-1.5 hover:bg-surface-hover"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
              {(m.displayName?.trim() || m.email)[0]?.toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-text">{m.displayName?.trim() || m.email}</p>
              <p className="truncate text-xs text-muted">{m.email}</p>
            </div>
            {canManageRoles ? (
              <select
                value={m.role}
                disabled={roleChange.isPending}
                onChange={(e) => roleChange.mutate({ userId: m.userId, role: e.target.value as WorkspaceRole })}
                aria-label={`Role for ${m.email}`}
                className={selectClass}
              >
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs text-muted">
                {ROLES.find((r) => r.id === m.role)?.label ?? m.role}
              </span>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
