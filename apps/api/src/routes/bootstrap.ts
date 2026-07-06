/**
 * Bootstrap-exempt routes (plan.md §5.3): JWT required, NO X-Workspace-Id.
 * A brand-new user with zero memberships must be able to call these.
 */
import { Hono } from 'hono';
import { createWorkspaceInput } from '@flowtick/shared';
import { createWorkspace, publishEvent, workspacesForUser } from '@flowtick/db';
import { parseBody } from '../errors';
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

  // GET /v1/workspaces
  app.get('/workspaces', async (c) => {
    const user = c.get('user');
    const workspaces = await workspacesForUser(deps.db, user.id);
    return c.json({ workspaces });
  });

  // POST /v1/workspaces -> creator becomes global_admin + gets an Inbox list
  app.post('/workspaces', async (c) => {
    const user = c.get('user');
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
