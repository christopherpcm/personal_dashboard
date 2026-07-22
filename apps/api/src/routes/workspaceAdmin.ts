/**
 * Workspace administration (plan.md §11): members, invites, role changes.
 * All behind the workspace gate + admin permissions.
 */
import { Hono } from 'hono';
import { createInviteInput, updateMemberRoleInput } from '@flowtick/shared';
import { findUserByEmail, publishEvent } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import { assertPathWorkspaceMatches, requirePermission } from '../middleware/workspace';
import type { AppDeps, AppEnv } from '../types';

export function workspaceAdminRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/workspaces/:id/members (admin)
  app.get('/workspaces/:id/members', requirePermission('workspace.members.view'), async (c) => {
    assertPathWorkspaceMatches(c.req.param('id'), c.get('workspaceId'));
    const members = await c.get('scoped').members.all();
    return c.json({ members });
  });

  // POST /v1/workspaces/:id/invites (admin) — email invite row, matched at
  // that user's next login (no Cognito admin APIs).
  app.post('/workspaces/:id/invites', requirePermission('workspace.members.invite'), async (c) => {
    assertPathWorkspaceMatches(c.req.param('id'), c.get('workspaceId'));
    const scoped = c.get('scoped');
    const input = await parseBody(c, createInviteInput);

    // project_admin can invite, but only global_admin may create a peer/
    // superior — otherwise a project_admin could hand out global_admin.
    if (input.role === 'global_admin' && c.get('role') !== 'global_admin') {
      throw new ApiError(403, 'forbidden', 'Only a global admin can invite someone as global admin');
    }

    // Already a member? -> conflict.
    const existingUser = await findUserByEmail(deps.db, input.email);
    if (existingUser) {
      const membership = await scoped.members.byUserId(existingUser.id);
      if (membership) {
        throw new ApiError(409, 'conflict', 'That user is already a member of this workspace');
      }
    }

    const created = await scoped.invites.create({
      email: input.email,
      role: input.role,
      invitedBy: c.get('user').id,
    });
    if (!created) {
      // unique open invite per (workspace, email) — return the existing one
      const existing = await scoped.invites.openByEmail(input.email);
      return c.json({ invite: existing }, 200);
    }
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'invite.created',
      entity: 'invite',
      entityId: created.id,
    });
    return c.json({ invite: created }, 201);
  });

  // PATCH /v1/workspaces/:id/members/:uid (admin) — change role
  app.patch(
    '/workspaces/:id/members/:uid',
    requirePermission('workspace.members.changeRole'),
    async (c) => {
      assertPathWorkspaceMatches(c.req.param('id'), c.get('workspaceId'));
      const scoped = c.get('scoped');
      const targetUserId = c.req.param('uid');
      const input = await parseBody(c, updateMemberRoleInput);

      const target = await scoped.members.byUserId(targetUserId);
      if (!target) {
        throw new ApiError(404, 'not_found', 'No such member in this workspace');
      }
      // never demote the last global_admin (workspace would become unmanageable)
      if (target.role === 'global_admin' && input.role !== 'global_admin') {
        const admins = await scoped.members.countByRole('global_admin');
        if (admins <= 1) {
          throw new ApiError(409, 'conflict', 'Cannot demote the last global admin');
        }
      }

      const updated = await scoped.members.updateRole(targetUserId, input.role);
      await publishEvent(deps.sql, c.get('workspaceId'), {
        type: 'membership.updated',
        entity: 'membership',
        entityId: targetUserId,
      });
      return c.json({ member: updated });
    },
  );

  return app;
}
