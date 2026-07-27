/**
 * /v1/projects CRUD + member management (plan.md §7.1, §11).
 *
 * - create: project_admin | global_admin
 * - edit / members: lead | global_admin
 * - delete: lead | global_admin
 * - view: project members (+ global_admin)
 */
import { Hono } from 'hono';
import {
  addProjectMemberInput,
  createProjectInput,
  updateProjectInput,
  type ProjectMemberWire,
} from '@flowtick/shared';
import { publishEvent } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { requirePermission } from '../../middleware/workspace';
import { sendPushToUser } from '../../notify/pushService';
import { sendEmailToUser } from '../../notify/emailService';
import { renderProjectAddedEmail } from '../../notify/emailTemplates';
import { signUnsubscribeToken } from '../../notify/unsubscribeToken';
import type { AppDeps, AppEnv } from '../../types';
import { loadProject, pscope, requireCan } from './context';

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  );
}

export function projectCrudRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/projects — projects the caller can see
  app.get('/projects', async (c) => {
    const scope = pscope(deps, c);
    const projects =
      c.get('role') === 'global_admin'
        ? await scope.projects.all()
        : await scope.projects.forUser(c.get('user').id);
    return c.json({ projects });
  });

  // GET /v1/projects/overview — overview cards for the /projects page: per
  // project its members, active sprint, and active-sprint done/total counts.
  // Same visibility as GET /v1/projects. MUST be registered before
  // `/projects/:id` so "overview" is not parsed as a project id.
  app.get('/projects/overview', async (c) => {
    const scope = pscope(deps, c);
    const projects = await scope.projects.overview(
      c.get('user').id,
      c.get('role') === 'global_admin',
    );
    return c.json({ projects });
  });

  // POST /v1/projects — project_admin | global_admin
  app.post('/projects', requirePermission('project.create'), async (c) => {
    const scope = pscope(deps, c);
    const user = c.get('user');
    const input = await parseBody(c, createProjectInput);

    const leadUserId = input.leadUserId ?? user.id;
    if (leadUserId !== user.id && !(await scope.members.isWorkspaceMember(leadUserId))) {
      throw new ApiError(404, 'not_found', 'Lead is not a member of this workspace');
    }
    if (await scope.projects.keyExists(input.key)) {
      throw new ApiError(409, 'conflict', `Project key "${input.key}" is already in use`);
    }

    let project;
    try {
      project = await scope.projects.create(
        {
          name: input.name,
          key: input.key,
          description: input.description,
          color: input.color,
          leadUserId,
        },
        [leadUserId, user.id], // lead + creator start as members
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(409, 'conflict', `Project key "${input.key}" is already in use`);
      }
      throw err;
    }

    await scope.activity.add({
      entityType: 'project',
      entityId: project.id,
      actorId: user.id,
      action: 'project.created',
      meta: { projectId: project.id, name: project.name, key: project.key },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'project.created',
      entity: 'project',
      entityId: project.id,
    });
    return c.json({ project }, 201);
  });

  // GET /v1/projects/:id — project + members (visible to viewers)
  app.get('/projects/:id', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const [members, labels] = await Promise.all([
      ctx.scope.members.ofProject(ctx.project.id),
      ctx.scope.labels.forProject(ctx.project.id),
    ]);
    const wire: ProjectMemberWire[] = members.map((m) => ({
      ...m,
      isLead: m.userId === ctx.project.leadUserId,
    }));
    return c.json({ project: ctx.project, members: wire, labels });
  });

  // PATCH /v1/projects/:id — lead | global_admin
  app.patch('/projects/:id', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.edit', ctx.resource());
    const input = await parseBody(c, updateProjectInput);

    if (input.key !== undefined && (await ctx.scope.projects.keyExists(input.key, ctx.project.id))) {
      throw new ApiError(409, 'conflict', `Project key "${input.key}" is already in use`);
    }
    if (input.leadUserId !== undefined && input.leadUserId !== ctx.project.leadUserId) {
      if (!(await ctx.scope.members.isWorkspaceMember(input.leadUserId))) {
        throw new ApiError(404, 'not_found', 'Lead is not a member of this workspace');
      }
      // the new lead must be a project member; add them if needed
      await ctx.scope.members.add(ctx.project.id, input.leadUserId);
    }

    const project = await ctx.scope.projects.update(ctx.project.id, input);
    if (!project) throw new ApiError(404, 'not_found', 'Project not found');

    await ctx.scope.activity.add({
      entityType: 'project',
      entityId: project.id,
      actorId: c.get('user').id,
      action: 'project.updated',
      meta: { projectId: project.id, changed: Object.keys(input) },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'project.updated',
      entity: 'project',
      entityId: project.id,
    });
    return c.json({ project });
  });

  // DELETE /v1/projects/:id — lead | global_admin (soft delete)
  app.delete('/projects/:id', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.delete', ctx.resource());
    await ctx.scope.projects.softDelete(ctx.project.id);
    await ctx.scope.activity.add({
      entityType: 'project',
      entityId: ctx.project.id,
      actorId: c.get('user').id,
      action: 'project.deleted',
      meta: { projectId: ctx.project.id, name: ctx.project.name },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'project.deleted',
      entity: 'project',
      entityId: ctx.project.id,
    });
    return c.body(null, 204);
  });

  // GET /v1/projects/:id/members
  app.get('/projects/:id/members', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    const members = await ctx.scope.members.ofProject(ctx.project.id);
    const wire: ProjectMemberWire[] = members.map((m) => ({
      ...m,
      isLead: m.userId === ctx.project.leadUserId,
    }));
    return c.json({ members: wire });
  });

  // GET /v1/projects/:id/members/candidates — workspace members not yet in
  // the project (for the add-member picker; lead | global_admin)
  app.get('/projects/:id/members/candidates', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.members.manage', ctx.resource());
    const [wsMembers, current] = await Promise.all([
      ctx.scope.members.workspaceMembers(),
      ctx.scope.members.ofProject(ctx.project.id),
    ]);
    const inProject = new Set(current.map((m) => m.userId));
    const candidates = wsMembers
      .filter((m) => !inProject.has(m.userId))
      .map(({ userId, email, displayName }) => ({ userId, email, displayName }));
    return c.json({ candidates });
  });

  // POST /v1/projects/:id/members — lead | global_admin
  app.post('/projects/:id/members', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.members.manage', ctx.resource());
    const input = await parseBody(c, addProjectMemberInput);
    if (!(await ctx.scope.members.isWorkspaceMember(input.userId))) {
      throw new ApiError(404, 'not_found', 'No such member in this workspace');
    }
    const added = await ctx.scope.members.add(ctx.project.id, input.userId);
    if (added) {
      const actor = c.get('user');
      const actorId = actor.id;
      const workspaceId = c.get('workspaceId');
      await ctx.scope.activity.add({
        entityType: 'project',
        entityId: ctx.project.id,
        actorId,
        action: 'project.member_added',
        meta: { projectId: ctx.project.id, userId: input.userId },
      });
      await publishEvent(deps.sql, workspaceId, {
        type: 'project.updated',
        entity: 'project',
        entityId: ctx.project.id,
      });

      // Notify the newly-added user (unless they added themselves).
      if (input.userId !== actorId) {
        const notification = await ctx.scope.notifications.create({
          userId: input.userId,
          type: 'project.added',
          payload: {
            projectId: ctx.project.id,
            projectName: ctx.project.name,
            byUserId: actorId,
          },
        });
        await publishEvent(deps.sql, workspaceId, {
          type: 'notification.created',
          entity: 'notification',
          entityId: notification.id,
          // RT-4: a notification belongs to one person — don't tell the whole
          // workspace that it happened.
          audienceUserId: input.userId,
        });
        // Push + email are best-effort: a delivery failure must never 500 the
        // member add (both services are also internally no-throw, but the
        // guard keeps that contract local). appUrl resolves like board.ts (§7.5).
        try {
          const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
          const projectPath = `/project/${ctx.project.id}`;
          const addedByName = actor.displayName ?? actor.email;
          await sendPushToUser(deps.db, input.userId, {
            title: 'Added to a project',
            body: ctx.project.name,
            url: projectPath,
            tag: `project-added-${ctx.project.id}`,
          });
          await sendEmailToUser(deps.db, input.userId, {
            ...renderProjectAddedEmail({
              projectName: ctx.project.name,
              adderName: addedByName,
              appUrl,
              projectPath,
              unsubscribeUrl: `${appUrl}/v1/notify/unsubscribe?token=${signUnsubscribeToken(input.userId, 'projectAdds')}`,
            }),
            category: 'projectAdds',
          });
        } catch (err) {
          console.error('[project.members.add] push/email delivery failed:', err);
        }
      }
    }
    return c.json({ member: { projectId: ctx.project.id, userId: input.userId } }, added ? 201 : 200);
  });

  // DELETE /v1/projects/:id/members/:uid — lead | global_admin
  app.delete('/projects/:id/members/:uid', async (c) => {
    const ctx = await loadProject(deps, c, c.req.param('id'));
    requireCan(c, 'project.members.manage', ctx.resource());
    const targetId = c.req.param('uid');
    if (targetId === ctx.project.leadUserId) {
      // A project_admin lead must reassign the lead role before removing
      // themselves; global_admin can force it through directly (clearing
      // the lead slot rather than leaving it pointing at a removed member).
      if (c.get('role') !== 'global_admin') {
        throw new ApiError(409, 'conflict', 'Change the project lead before removing them');
      }
      await ctx.scope.projects.update(ctx.project.id, { leadUserId: null });
    }
    const removed = await ctx.scope.members.remove(ctx.project.id, targetId);
    if (!removed) {
      throw new ApiError(404, 'not_found', 'Not a member of this project');
    }
    await ctx.scope.activity.add({
      entityType: 'project',
      entityId: ctx.project.id,
      actorId: c.get('user').id,
      action: 'project.member_removed',
      meta: { projectId: ctx.project.id, userId: targetId },
    });
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'project.updated',
      entity: 'project',
      entityId: ctx.project.id,
    });
    return c.body(null, 204);
  });

  return app;
}
