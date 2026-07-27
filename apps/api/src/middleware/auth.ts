import { createMiddleware } from 'hono/factory';
import { ROLES, type Role } from '@flowtick/shared';
import { acceptOpenInvites, autoProvisionMembership, upsertUserFromClaims } from '@flowtick/db';
import { ApiError } from '../errors';
import type { AppDeps, AppEnv } from '../types';

/** Privilege order, least to most. Index = how much a role can do. */
const ROLE_RANK: Record<Role, number> = { member: 0, project_admin: 1, global_admin: 2 };

/**
 * Clamp an IdP-asserted role to the highest level auto-provisioning may grant
 * (red-team finding RT-1).
 *
 * Auto-provisioning trusts `custom:role` from the token. That attribute is
 * `Mutable: true` in the pool and the app client does not restrict
 * WriteAttributes, so it is self-assertable by any principal that can reach
 * Cognito's UpdateUserAttributes with an `aws.cognito.signin.user.admin`-scoped
 * access token — which the enabled SRP flow issues. Federated users can't
 * (their hosted-UI tokens lack that scope) and public sign-up is off, so this
 * needs an admin-created native account — but "a user attribute the user can
 * write" must never be the only thing standing between someone and
 * global_admin on first login.
 *
 * Under-privileging fails safe: an admin can always promote. Over-privileging
 * is a workspace takeover. Default cap is therefore `member`; operators who
 * genuinely want Entra roles to drive elevation set AUTO_PROVISION_MAX_ROLE.
 */
export function capAutoProvisionRole(claimed: Role | undefined, maxRole: Role = 'member'): Role {
  const want = claimed ?? 'member';
  return ROLE_RANK[want] > ROLE_RANK[maxRole] ? maxRole : want;
}

/** Parse AUTO_PROVISION_MAX_ROLE; anything unrecognized falls back to `member`. */
export function parseMaxRole(raw: string | undefined): Role {
  return raw && (ROLES as readonly string[]).includes(raw) ? (raw as Role) : 'member';
}

/**
 * Bearer-token auth (plan.md §5.1): userId/email come ONLY from the verified
 * token, never the body. Login side effects on ANY authenticated request:
 * upsert the users row from token claims, accept matching open invites, and
 * (when AUTO_PROVISION_WORKSPACE_ID is set) auto-join that workspace using
 * the token's role claim — see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md.
 */
export function authMiddleware(
  deps: Pick<AppDeps, 'verifier' | 'db' | 'autoProvisionWorkspaceId'> & {
    autoProvisionMaxRole?: Role;
  },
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
        // SECURITY (red-team RT-1): the role here comes from the token's
        // `custom:role` claim, and in this Cognito pool that attribute is
        // Mutable with the app client's WriteAttributes unset — so a native
        // (admin-created) user holding an SRP access token can set it on
        // themselves and be auto-provisioned straight into global_admin on
        // first login. Cap what a self-assertable claim can buy.
        capAutoProvisionRole(claims.role, deps.autoProvisionMaxRole),
      );
    }

    c.set('user', user);
    await next();
  });
}
