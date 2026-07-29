/**
 * Bootstrap-exempt routes (plan.md §5.3): JWT required, NO X-Workspace-Id.
 * A brand-new user with zero memberships must be able to call these.
 */
import { Hono } from 'hono';
import { can, createWorkspaceInput, updateMeInput } from '@flowtick/shared';
import {
  createWorkspace,
  publishEvent,
  setUserTimezone,
  workspacesForUser,
} from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';

export function bootstrapRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/me -> profile + workspaces (+role per workspace)
  app.get('/me', async (c) => {
    const user = c.get('user');
    const workspaces = await workspacesForUser(deps.db, user.id);
    return c.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        timezone: user.timezone,
      },
      workspaces,
    });
  });

  // PATCH /v1/me — user-level settings (currently: timezone).
  //
  // Bootstrap-exempt ON PURPOSE: a brand-new user has no workspace yet, and the
  // frontend saves their detected timezone during that very first /v1/me call.
  // Putting this behind the workspace gate would 400 exactly when it matters.
  app.patch('/me', async (c) => {
    const input = await parseBody(c, updateMeInput);
    const user = c.get('user');
    if (input.timezone) {
      await setUserTimezone(deps.db, user.id, input.timezone);
    }
    return c.json({ user: { id: user.id, timezone: input.timezone ?? user.timezone } });
  });

  // GET /v1/workspaces
  app.get('/workspaces', async (c) => {
    const user = c.get('user');
    const workspaces = await workspacesForUser(deps.db, user.id);
    return c.json({ workspaces });
  });

  // POST /v1/workspaces -> creator becomes global_admin + gets an Inbox list.
  // Gated: a brand-new user with zero memberships may bootstrap their first
  // workspace; anyone with existing memberships needs global_admin in at
  // least one of them (plain members/project_admins can't spin up extras).
  app.post('/workspaces', async (c) => {
    const user = c.get('user');
    const existing = await workspacesForUser(deps.db, user.id);
    if (existing.length > 0 && !existing.some((w) => can(w.role, 'workspace.create'))) {
      throw new ApiError(403, 'forbidden', 'Only a global admin can create additional workspaces');
    }
    const input = await parseBody(c, createWorkspaceInput);
    const workspace = await createWorkspace(deps.db, input.name, user.id);
    await publishEvent(deps.sql, workspace.id, {
      type: 'workspace.created',
      entity: 'workspace',
      entityId: workspace.id,
    });
    return c.json(
      { workspace: { id: workspace.id, name: workspace.name, role: 'global_admin' } },
      201,
    );
  });

  return app;
}
