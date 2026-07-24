import { useState } from 'react';
import type { FormEvent } from 'react';

import { useAuth } from './AuthContext';

/** Shown after login when GET /v1/me returns zero workspaces. */
export function CreateWorkspaceCard() {
  const { createWorkspace, logout, session } = useAuth();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createWorkspace(name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create workspace');
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-[380px] rounded bg-surface p-8 shadow-popover">
        <h1 className="mb-1 text-lg font-semibold text-text">Create a workspace</h1>
        <p className="mb-5 text-xs text-muted">
          {session?.profile.displayName ?? 'You'} — you don&apos;t belong to any workspace yet.
        </p>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <input
            type="text"
            required
            placeholder="Workspace name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-10 rounded border border-border bg-canvas px-3 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="h-10 rounded bg-accent text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create workspace'}
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="text-xs text-muted hover:text-text"
          >
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
