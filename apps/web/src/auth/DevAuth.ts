import { apiFetch, NetworkError } from '../lib/api/client';
import type { AuthProvider, AuthSession, UserProfile } from './AuthProvider';

const STORAGE_KEY = 'flowtick.dev-auth';

interface StoredSession {
  token: string | null;
  profile: UserProfile;
  offline: boolean;
}

function save(session: StoredSession) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

function load(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.profile?.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Default auth for local dev: minimal login screen → POST /v1/dev/login.
 * If the backend is down, degrades to an offline dev profile so the shell
 * still renders with mock data (a banner is shown by the app chrome).
 */
export class DevAuth implements AuthProvider {
  readonly kind = 'dev' as const;
  private session: StoredSession | null = null;

  async restore(): Promise<AuthSession | null> {
    this.session = load();
    return this.session;
  }

  async login(input?: { email: string; displayName: string }): Promise<AuthSession> {
    if (!input) throw new Error('DevAuth.login requires email + displayName');
    const profile: UserProfile = { email: input.email, displayName: input.displayName };
    try {
      const res = await apiFetch<{ token: string }>('/v1/dev/login', {
        method: 'POST',
        body: { email: input.email, displayName: input.displayName },
        skipWorkspaceHeader: true,
      });
      this.session = { token: res.token, profile, offline: false };
    } catch (err) {
      if (err instanceof NetworkError) {
        // Backend unreachable — offline dev profile, shell renders on mocks.
        this.session = { token: null, profile, offline: true };
      } else {
        throw err;
      }
    }
    save(this.session);
    return this.session;
  }

  async logout(): Promise<void> {
    this.session = null;
    localStorage.removeItem(STORAGE_KEY);
  }

  getToken(): string | null {
    return this.session?.token ?? null;
  }
}
