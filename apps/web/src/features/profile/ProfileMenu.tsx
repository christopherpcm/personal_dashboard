/**
 * Profile popover anchored to the rail avatar (fix #4). Replaces the old
 * click-to-sign-out avatar with a real menu: identity, current workspace +
 * role, a workspace switcher, the projects the user belongs to, a Settings
 * link, and a clearly-separated Sign out. Accessible via useFocusTrap
 * (Tab cycles, Escape / outside-click close, focus restore).
 */
import { useQueryClient } from '@tanstack/react-query';
import { Check, FolderKanban, LogOut, Plus, Settings } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { useNavigate } from 'react-router';

import { useAuth } from '../../auth/AuthContext';
import { Sheet } from '../../components/ui/Sheet';
import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { useProjectList, useWorkspaceRole } from '../projects/hooks';

/** Human-readable role label + a one-line description of what it grants. */
const ROLE_INFO: Record<string, { label: string; desc: string }> = {
  member: { label: 'Member', desc: 'Work on the projects you’re added to.' },
  project_admin: {
    label: 'Project Admin',
    desc: 'Create projects and manage the ones you lead.',
  },
  global_admin: { label: 'Global Admin', desc: 'Full access across the whole workspace.' },
};

export function ProfileMenu() {
  const { session, logout, createWorkspace } = useAuth();
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const role = useWorkspaceRole();
  const { data: projects } = useProjectList();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const { isPhone } = useBreakpoint();
  // On phone the Sheet primitive owns the focus trap (Esc / scrim close).
  useFocusTrap(panelRef, open && !isPhone, () => setOpen(false));

  const submitNewWorkspace = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await createWorkspace(name);
      qc.clear(); // fresh workspace scope
      setCreating(false);
      setNewName('');
      setOpen(false);
      navigate('/today');
    } finally {
      setBusy(false);
    }
  };

  const displayName = session?.profile.displayName ?? 'User';
  const email = session?.profile.email ?? '';
  const initial = displayName[0]?.toUpperCase() ?? 'U';
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const roleInfo = (role && ROLE_INFO[role]) || null;

  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  const switchWorkspace = (id: string) => {
    if (id === activeWorkspaceId) {
      setOpen(false);
      return;
    }
    setActiveWorkspace(id);
    qc.clear(); // full re-scope — every cached query belongs to the old workspace
    setOpen(false);
    navigate('/today');
  };

  return (
    <div className="relative">
      <button
        title={displayName}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="mb-5 flex h-9 w-9 items-center justify-center rounded-lg bg-[#8D6E63] text-sm font-semibold text-white"
      >
        {initial}
      </button>

      {open && (
        <PanelShell isPhone={isPhone} panelRef={panelRef} onClose={() => setOpen(false)}>
          {/* Identity */}
          <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#8D6E63] text-base font-semibold text-white">
              {initial}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-text">{displayName}</p>
              {email && <p className="truncate text-xs text-muted">{email}</p>}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {/* Current workspace + role */}
            <div className="border-b border-border px-4 py-3">
              <p className="text-[11px] font-medium uppercase tracking-wide text-faint">
                Workspace
              </p>
              <p className="mt-1 truncate text-sm text-text">{activeWs?.name ?? 'No workspace'}</p>
              {roleInfo && (
                <>
                  <span className="mt-1.5 inline-block rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                    {roleInfo.label}
                  </span>
                  <p className="mt-1 text-xs leading-snug text-muted">{roleInfo.desc}</p>
                </>
              )}
            </div>

            {/* Workspace switcher + create */}
            <div className="border-b border-border py-1">
              <p className="px-4 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">
                Switch workspace
              </p>
              {workspaces.map((w) => (
                <button
                  key={w.id}
                  role="menuitem"
                  onClick={() => switchWorkspace(w.id)}
                  className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
                >
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  {w.id === activeWorkspaceId && (
                    <Check size={14} className="shrink-0 text-accent" />
                  )}
                </button>
              ))}
              {role === 'global_admin' &&
                (creating ? (
                  <div className="px-4 py-2">
                    <input
                      autoFocus
                      value={newName}
                      placeholder="Workspace name"
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void submitNewWorkspace();
                        if (e.key === 'Escape') {
                          setCreating(false);
                          setNewName('');
                        }
                      }}
                      className="w-full rounded border border-border bg-canvas px-2 py-1 text-sm text-text outline-none focus:border-accent"
                    />
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        onClick={() => {
                          setCreating(false);
                          setNewName('');
                        }}
                        className="rounded px-2 py-1 text-xs text-muted hover:text-text"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => void submitNewWorkspace()}
                        disabled={!newName.trim() || busy}
                        className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {busy ? 'Creating…' : 'Create'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    role="menuitem"
                    onClick={() => setCreating(true)}
                    className="flex w-full items-center gap-2.5 px-4 py-1.5 text-left text-sm text-accent hover:bg-surface-hover"
                  >
                    <Plus size={15} className="shrink-0" />
                    New workspace
                  </button>
                ))}
            </div>

            {/* Projects you're in */}
            <div className="border-b border-border py-1">
              <p className="px-4 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">
                Projects you’re in
              </p>
              {(projects ?? []).length === 0 ? (
                <p className="px-4 pb-2 text-xs text-faint">No projects yet.</p>
              ) : (
                (projects ?? []).map((p) => (
                  <button
                    key={p.id}
                    role="menuitem"
                    onClick={() => go(`/project/${p.id}`)}
                    className="flex w-full items-center gap-2.5 px-4 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
                  >
                    <FolderKanban size={15} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: p.color ?? 'var(--text-faint)' }}
                    />
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Settings + Sign out */}
          <div className="border-t border-border py-1">
            <button
              role="menuitem"
              onClick={() => go('/settings')}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-text hover:bg-surface-hover"
            >
              <Settings size={15} className="shrink-0 text-muted" />
              Settings
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void logout();
              }}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-danger hover:bg-surface-hover"
            >
              <LogOut size={15} className="shrink-0" />
              Sign out
            </button>
          </div>
        </PanelShell>
      )}
    </div>
  );
}

/**
 * Container for the menu body (plan Task 5.1): a full-width bottom Sheet on
 * phone, the unchanged anchored popover on tablet/desktop. Content is identical
 * either way — only the shell swaps.
 */
function PanelShell({
  isPhone,
  panelRef,
  onClose,
  children,
}: {
  isPhone: boolean;
  // React 19: useRef<T>(null) yields RefObject<T | null> rather than
  // RefObject<T>, so the prop has to admit the null the ref genuinely holds
  // before mount. Widening here beats casting at the call site.
  panelRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  if (isPhone) {
    return (
      <Sheet open onClose={onClose} label="Account">
        <div className="flex max-h-[85dvh] flex-col">{children}</div>
      </Sheet>
    );
  }
  return (
    <div
      ref={panelRef}
      role="menu"
      aria-label="Account"
      className="fixed left-16 top-3 z-50 flex max-h-[calc(100dvh-24px)] w-72 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-[var(--shadow)]"
    >
      {children}
    </div>
  );
}
