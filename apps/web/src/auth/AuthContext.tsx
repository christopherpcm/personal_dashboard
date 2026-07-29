import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError, apiFetch, configureApiClient, NetworkError } from '../lib/api/client';
import { getActiveWorkspaceId, useWorkspaceStore } from '../store/workspaceStore';
import { detectBrowserTimezone, setSavedTimezone } from '../lib/timezone';
import type { AuthProvider, AuthSession } from './AuthProvider';
import { isOidcConfigured } from './AuthProvider';
import { DevAuth } from './DevAuth';
import { OidcAuth } from './OidcAuth';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface MeResponse {
  user: { id: string; email: string; displayName: string; timezone?: string | null };
  workspaces: { id: string; name: string; role: string }[];
}

interface AuthContextValue {
  status: AuthStatus;
  session: AuthSession | null;
  provider: AuthProvider;
  /** True when signed in but the backend is unreachable → shell runs on mocks. */
  offline: boolean;
  /** True when /v1/me returned zero workspaces → show the create-workspace card. */
  needsWorkspace: boolean;
  login: (input?: { email: string; displayName: string }) => Promise<void>;
  completeLogin: () => Promise<void>;
  logout: () => Promise<void>;
  createWorkspace: (name: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthContextProvider({ children }: { children: ReactNode }) {
  const provider = useMemo<AuthProvider>(
    () => (isOidcConfigured() ? new OidcAuth() : new DevAuth()),
    [],
  );
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [offline, setOffline] = useState(false);
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const setWorkspaces = useWorkspaceStore((s) => s.setWorkspaces);
  const resetWorkspaces = useWorkspaceStore((s) => s.reset);
  const configured = useRef(false);

  if (!configured.current) {
    configured.current = true;
    configureApiClient({
      getToken: () => provider.getToken(),
      getWorkspaceId: () => getActiveWorkspaceId(),
    });
  }

  /** Fetch /v1/me and hydrate workspace state; degrade gracefully offline. */
  const bootstrapWorkspaces = useCallback(async () => {
    try {
      const me = await apiFetch<MeResponse>('/v1/me', { skipWorkspaceHeader: true });
      setOffline(false);

      // TIMEZONE: adopt the account's saved zone so every date view and the
      // server-side digest agree, on every device. On a user's FIRST login there
      // is none, so detect it from the browser and persist it silently — a
      // modal asking "where are you?" is friction for something we can observe,
      // and Settings lets them change it whenever they like.
      setSavedTimezone(me.user.timezone ?? null);
      if (!me.user.timezone) {
        const detected = detectBrowserTimezone();
        setSavedTimezone(detected);
        // Best-effort: never block sign-in on this.
        void apiFetch('/v1/me', {
          method: 'PATCH',
          body: { timezone: detected },
          skipWorkspaceHeader: true,
        }).catch(() => undefined);
      }
      if (me.workspaces.length === 0) {
        setNeedsWorkspace(true);
      } else {
        setNeedsWorkspace(false);
        setWorkspaces(me.workspaces);
      }
    } catch (err) {
      if (err instanceof NetworkError) {
        // Backend absent: run the shell on mock data with a visible banner.
        setOffline(true);
        setNeedsWorkspace(false);
        setWorkspaces([{ id: 'offline', name: 'Offline workspace', role: 'global_admin' }]);
      } else if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        // Stale/expired/invalid token: don't leave the app "signed in" with no
        // workspace (every scoped call would keep 401ing). Clear the session so
        // the user re-logs and gets a fresh token.
        await provider.logout();
        resetWorkspaces();
        setSession(null);
        setNeedsWorkspace(false);
        setOffline(false);
        setStatus('signedOut');
      } else {
        throw err;
      }
    }
  }, [provider, resetWorkspaces, setWorkspaces]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const restored = await provider.restore();
      if (cancelled) return;
      if (!restored) {
        setStatus('signedOut');
        return;
      }
      setSession(restored);
      setOffline(restored.offline);
      setStatus('signedIn');
      if (!restored.offline) await bootstrapWorkspaces();
      else setWorkspaces([{ id: 'offline', name: 'Offline workspace', role: 'global_admin' }]);
    })();
    return () => {
      cancelled = true;
    };
  }, [provider, bootstrapWorkspaces, setWorkspaces]);

  const login = useCallback(
    async (input?: { email: string; displayName: string }) => {
      const s = await provider.login(input);
      setSession(s);
      setOffline(s.offline);
      setStatus('signedIn');
      if (!s.offline) await bootstrapWorkspaces();
      else setWorkspaces([{ id: 'offline', name: 'Offline workspace', role: 'global_admin' }]);
    },
    [provider, bootstrapWorkspaces, setWorkspaces],
  );

  const completeLogin = useCallback(async () => {
    if (!provider.completeLogin) return;
    const s = await provider.completeLogin();
    setSession(s);
    setOffline(false);
    setStatus('signedIn');
    await bootstrapWorkspaces();
  }, [provider, bootstrapWorkspaces]);

  const logout = useCallback(async () => {
    await provider.logout();
    resetWorkspaces();
    setSession(null);
    setNeedsWorkspace(false);
    setOffline(false);
    setStatus('signedOut');
  }, [provider, resetWorkspaces]);

  const createWorkspace = useCallback(async (name: string) => {
    const res = await apiFetch<{ workspace: { id: string; name: string; role: string } }>(
      '/v1/workspaces',
      {
        method: 'POST',
        body: { name },
        skipWorkspaceHeader: true,
      },
    );
    const nw = { id: res.workspace.id, name: res.workspace.name, role: 'global_admin' };
    // Append to the existing list (don't clobber other workspaces) and make the
    // new one active. Works for both the first workspace and additional ones.
    const store = useWorkspaceStore.getState();
    const existing = store.workspaces.filter((w) => w.id !== 'offline');
    store.setWorkspaces([...existing, nw]);
    store.setActiveWorkspace(nw.id);
    setNeedsWorkspace(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      provider,
      offline,
      needsWorkspace,
      login,
      completeLogin,
      logout,
      createWorkspace,
    }),
    [status, session, provider, offline, needsWorkspace, login, completeLogin, logout, createWorkspace],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthContextProvider');
  return ctx;
}
