import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';

import { useAuth } from './AuthContext';

/**
 * Minimal TickTick-dark login. DevAuth: email + display name. OidcAuth: a
 * single "Continue with Cognito" button that starts the redirect.
 */
export function LoginPage() {
  const { provider, login } = useAuth();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (provider.kind === 'dev') {
        await login({ email: email.trim(), displayName: displayName.trim() || email.trim() });
      } else {
        await login();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-canvas">
      <div className="w-[360px] rounded bg-surface p-8 shadow-popover">
        <div className="mb-6 flex flex-col items-center gap-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-accent">
            <CheckCircle2 size={24} className="text-white" />
          </span>
          <h1 className="text-lg font-semibold text-text">Sign in to FlowTick</h1>
          {provider.kind === 'dev' && (
            <p className="text-xs text-muted">Dev login — no password required</p>
          )}
        </div>

        {provider.kind === 'dev' ? (
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <input
              type="email"
              required
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-10 rounded border border-border bg-canvas px-3 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <input
              type="text"
              placeholder="Display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="h-10 rounded border border-border bg-canvas px-3 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none"
            />
            {error && <p className="text-xs text-danger">{error}</p>}
            <button
              type="submit"
              disabled={busy || !email.trim()}
              className="mt-1 h-10 rounded bg-accent text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            {error && <p className="text-xs text-danger">{error}</p>}
            <button
              onClick={() => void onSubmit(new Event('submit') as unknown as FormEvent)}
              disabled={busy}
              className="h-10 rounded bg-accent text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {busy ? 'Redirecting…' : 'Continue with Cognito'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
