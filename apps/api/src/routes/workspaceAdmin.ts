/**
 * Workspace administration (plan.md §11): members, invites, role changes.
 * All behind the workspace gate + admin permissions.
 */
import { Hono } from 'hono';
import { createInviteInput, updateMemberRoleInput } from '@flowtick/shared';
import { findUserByEmail, publishEvent, removeMembership } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import { assertPathWorkspaceMatches, requirePermission } from '../middleware/workspace';
import { sendEmailToAddress } from '../notify/emailService';
import { renderInviteEmail } from '../notify/emailTemplates';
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
    // Invite email is transactional (email-only — the recipient has no user row
    // yet, so per-user prefs don't apply) and best-effort: a delivery failure
    // must never 500 the invite. sendEmailToAddress is itself no-throw, but the
    // guard keeps that contract local. appUrl resolves like notifyJobs (§6.5);
    // the app matches open invites to the verified email at login, so the app
    // root / login page is the correct accept URL.
    try {
      const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
      const actor = c.get('user');
      const workspace = await scoped.workspace.get();
      await sendEmailToAddress(
        input.email,
        renderInviteEmail({
          workspaceName: workspace?.name ?? 'your workspace',
          inviterName: actor.displayName ?? actor.email,
          acceptUrl: appUrl,
        }),
      );
    } catch (err) {
      console.error('[invite] email delivery failed:', err);
    }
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

  // DELETE /v1/workspaces/:id/members/:uid — evict a member (global_admin).
  //
  // Red-team RT-2: `workspace.members.remove` existed in the permission model
  // with NO route and NO UI, so there was no way to off-board anyone — and
  // because AUTO_PROVISION_WORKSPACE_ID re-runs on every authenticated request,
  // even deleting the row by hand was undone by the user's next call. Removal
  // is a soft delete precisely so it survives that.
  app.delete(
    '/workspaces/:id/members/:uid',
    requirePermission('workspace.members.remove'),
    async (c) => {
      assertPathWorkspaceMatches(c.req.param('id'), c.get('workspaceId'));
      const scoped = c.get('scoped');
      const targetUserId = c.req.param('uid');

      if (targetUserId === c.get('user').id) {
        throw new ApiError(
          409,
          'conflict',
          'You cannot remove yourself; ask another global admin to do it',
        );
      }

      const target = await scoped.members.byUserId(targetUserId);
      if (!target) {
        throw new ApiError(404, 'not_found', 'No such member in this workspace');
      }
      // Same invariant as the role change: never leave the workspace unmanageable.
      if (target.role === 'global_admin') {
        const admins = await scoped.members.countByRole('global_admin');
        if (admins <= 1) {
          throw new ApiError(409, 'conflict', 'Cannot remove the last global admin');
        }
      }

      const removed = await removeMembership(deps.db, c.get('workspaceId'), targetUserId);
      if (!removed) {
        throw new ApiError(404, 'not_found', 'No such member in this workspace');
      }
      await publishEvent(deps.sql, c.get('workspaceId'), {
        type: 'membership.updated',
        entity: 'membership',
        entityId: targetUserId,
      });
      return c.body(null, 204);
    },
  );

  return app;
}
