import { UserManager, WebStorageStateStore } from 'oidc-client-ts';
import type { User } from 'oidc-client-ts';

import type { AuthProvider, AuthSession, UserProfile } from './AuthProvider';
import { COGNITO_AUTHORITY, COGNITO_IDP_NAME } from './AuthProvider';

/**
 * Cognito code-flow + PKCE via oidc-client-ts (plan §2).
 *
 * Active only when VITE_COGNITO_AUTHORITY (+ VITE_COGNITO_CLIENT_ID) are set.
 * Structure is complete but cannot be exercised until the dev pool client is
 * configured with http://localhost:5173/auth/callback.
 */
export class OidcAuth implements AuthProvider {
  readonly kind = 'oidc' as const;
  private manager: UserManager;
  private user: User | null = null;

  constructor() {
    const clientId = (import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined) ?? '';
    this.manager = new UserManager({
      authority: COGNITO_AUTHORITY ?? '',
      client_id: clientId,
      redirect_uri: `${window.location.origin}/auth/callback`,
      post_logout_redirect_uri: window.location.origin,
      response_type: 'code', // + PKCE (oidc-client-ts default for code flow)
      scope: 'openid email profile',
      userStore: new WebStorageStateStore({ store: window.localStorage }),
      automaticSilentRenew: true,
      ...(COGNITO_IDP_NAME ? { extraQueryParams: { identity_provider: COGNITO_IDP_NAME } } : {}),
    });
  }

  private toSession(user: User): AuthSession {
    const profile: UserProfile = {
      email: (user.profile.email as string | undefined) ?? '',
      displayName:
        (user.profile.name as string | undefined) ??
        (user.profile.email as string | undefined) ??
        'User',
    };
    // The API verifies the Cognito ID token (carries sub + email), not the access token.
    return { token: user.id_token ?? null, profile, offline: false };
  }

  async restore(): Promise<AuthSession | null> {
    const user = await this.manager.getUser();
    if (!user || user.expired) return null;
    this.user = user;
    return this.toSession(user);
  }

  async login(): Promise<AuthSession> {
    await this.manager.signinRedirect();
    // Redirecting away — never resolves in this document.
    return new Promise<AuthSession>(() => {});
  }

  async completeLogin(): Promise<AuthSession> {
    const user = await this.manager.signinRedirectCallback();
    this.user = user;
    return this.toSession(user);
  }

  async logout(): Promise<void> {
    this.user = null;
    await this.manager.removeUser();
    // Full Cognito RP-initiated logout is a Wave 1 concern (needs hosted-UI config):
    // await this.manager.signoutRedirect();
  }

  getToken(): string | null {
    if (!this.user || this.user.expired) return null;
    return this.user.id_token ?? null;
  }
}
