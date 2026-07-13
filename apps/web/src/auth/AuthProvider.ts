/**
 * Auth abstraction (plan Deliverable 4).
 *
 * Two implementations:
 *  - `DevAuth`  — default when VITE_COGNITO_AUTHORITY is unset. Email + display
 *                 name → POST /v1/dev/login → {token}; persisted in localStorage.
 *  - `OidcAuth` — oidc-client-ts code+PKCE against the env-configured authority.
 *
 * Either way the app receives an `AuthSession`; the API client pulls the token
 * via `getToken()`. When the backend is unreachable the session degrades to
 * `offline: true` and the shell renders with mock data + a visible banner.
 */

export interface UserProfile {
  email: string;
  displayName: string;
  avatarUrl?: string;
}

export interface AuthSession {
  token: string | null;
  profile: UserProfile;
  /** True when the backend could not be reached and we fell back to a local dev profile. */
  offline: boolean;
}

export interface AuthProvider {
  readonly kind: 'dev' | 'oidc';
  /** Restore a persisted session (localStorage / oidc store). Null = signed out. */
  restore(): Promise<AuthSession | null>;
  /**
   * Dev: resolves with a session (possibly offline-degraded).
   * OIDC: starts a redirect and never resolves in this document.
   */
  login(input?: { email: string; displayName: string }): Promise<AuthSession>;
  /** OIDC only: finish the code+PKCE redirect on /auth/callback. */
  completeLogin?(): Promise<AuthSession>;
  logout(): Promise<void>;
  /** Current bearer token for the API client (null while offline/signed out). */
  getToken(): string | null;
}

export const COGNITO_AUTHORITY: string | undefined = import.meta.env.VITE_COGNITO_AUTHORITY as
  | string
  | undefined;

/** Cognito's configured name for the Entra ID OIDC identity provider, if any.
 *  When set, login redirects straight to Microsoft, skipping Cognito's own
 *  IdP-choice screen (see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md). */
export const COGNITO_IDP_NAME: string | undefined = import.meta.env.VITE_COGNITO_IDP_NAME as
  | string
  | undefined;

export function isOidcConfigured(): boolean {
  return typeof COGNITO_AUTHORITY === 'string' && COGNITO_AUTHORITY.length > 0;
}
