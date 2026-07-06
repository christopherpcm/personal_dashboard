import { createMiddleware } from 'hono/factory';
import { can, WORKSPACE_HEADER, type PermissionAction } from '@flowtick/shared';
import { findMembership, scopedDb } from '@flowtick/db';
import { ApiError } from '../errors';
import type { AppDeps, AppEnv } from '../types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The isolation gate (plan.md §5.2): resolves {userId, workspaceId, role}
 * from the X-Workspace-Id header against `memberships`. No membership -> 403.
 * Every downstream query goes through the scopedDb it installs.
 */
export function workspaceGate(deps: Pick<AppDeps, 'db'>) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const workspaceId = c.req.header(WORKSPACE_HEADER);
    if (!workspaceId) {
      throw new ApiError(
        400,
        'workspace_header_missing',
        `This endpoint requires the ${WORKSPACE_HEADER} header`,
      );
    }
    // Malformed ids and nonexistent workspaces are indistinguishable from
    // "not a member" — fail closed with 403 and leak nothing.
    if (!UUID_RE.test(workspaceId)) {
      throw new ApiError(403, 'forbidden', 'Not a member of this workspace');
    }

    const user = c.get('user');
    const membership = await findMembership(deps.db, workspaceId, user.id);
    if (!membership) {
      throw new ApiError(403, 'forbidden', 'Not a member of this workspace');
    }

    c.set('workspaceId', workspaceId);
    c.set('role', membership.role);
    c.set('scoped', scopedDb(deps.db, workspaceId, user.id));
    await next();
  });
}

/** 403 unless `can(role, action)` (context-free actions). */
export function requirePermission(action: PermissionAction) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!can(c.get('role'), action)) {
      throw new ApiError(403, 'forbidden', `Requires permission: ${action}`);
    }
    await next();
  });
}

/** For /v1/workspaces/:id/* routes: the path id must match the header scope. */
export function assertPathWorkspaceMatches(pathId: string, workspaceId: string): void {
  if (pathId !== workspaceId) {
    throw new ApiError(403, 'forbidden', `Path workspace id does not match ${WORKSPACE_HEADER}`);
  }
}
