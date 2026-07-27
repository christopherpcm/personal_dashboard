import { createMiddleware } from 'hono/factory';
import { acceptOpenInvites, autoProvisionMembership, upsertUserFromClaims } from '@flowtick/db';
import { ApiError } from '../errors';
import type { AppDeps, AppEnv } from '../types';

/**
 * Bearer-token auth (plan.md §5.1): userId/email come ONLY from the verified
 * token, never the body. Login side effects on ANY authenticated request:
 * upsert the users row from token claims, accept matching open invites, and
 * (when AUTO_PROVISION_WORKSPACE_ID is set) auto-join that workspace using
 * the token's role claim — see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md.
 */
export function authMiddleware(
  deps: Pick<AppDeps, 'verifier' | 'db' | 'autoProvisionWorkspaceId'>,
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header('authorization');
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      throw new ApiError(401, 'unauthorized', 'Missing Authorization: Bearer <token> header');
    }
    const token = header.slice(7).trim();

    let claims;
    try {
      claims = await deps.verifier.verify(token);
    } catch (err) {
      // The CLIENT still gets an opaque 401 (no oracle), but the reason has to
      // reach the operator: a blanket "Token verification failed" made a
      // production lockout on 2026-07-28 far harder to diagnose than it should
      // have been. Logs the reason only — never the token.
      console.warn(
        `[auth] token verification failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new ApiError(401, 'invalid_token', 'Token verification failed');
    }

    const user = await upsertUserFromClaims(deps.db, claims);
    await acceptOpenInvites(deps.db, user.id, user.email);
    if (deps.autoProvisionWorkspaceId) {
      await autoProvisionMembership(
        deps.db,
        deps.autoProvisionWorkspaceId,
        user.id,
        claims.role ?? 'member',
      );
    }

    c.set('user', user);
    await next();
  });
}
