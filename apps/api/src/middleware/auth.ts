import { createMiddleware } from 'hono/factory';
import { acceptOpenInvites, upsertUserFromClaims } from '@flowtick/db';
import { ApiError } from '../errors';
import type { AppDeps, AppEnv } from '../types';

/**
 * Bearer-token auth (plan.md §5.1): userId/email come ONLY from the verified
 * token, never the body. Login side effects on ANY authenticated request:
 * upsert the users row from token claims and accept matching open invites.
 */
export function authMiddleware(deps: Pick<AppDeps, 'verifier' | 'db'>) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header('authorization');
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      throw new ApiError(401, 'unauthorized', 'Missing Authorization: Bearer <token> header');
    }
    const token = header.slice(7).trim();

    let claims;
    try {
      claims = await deps.verifier.verify(token);
    } catch {
      throw new ApiError(401, 'invalid_token', 'Token verification failed');
    }

    const user = await upsertUserFromClaims(deps.db, claims);
    await acceptOpenInvites(deps.db, user.id, user.email);

    c.set('user', user);
    await next();
  });
}
