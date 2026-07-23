/**
 * /v1/schedule — opt-in auto-scheduling (Wave 3) + the prefs endpoint that
 * carries its server-side enable flag.
 *
 *   GET   /v1/me/prefs            → { autoSchedule }  (normalized, always safe)
 *   PATCH /v1/me/prefs            → shallow-merge into users.prefs
 *   POST  /v1/schedule/auto       → preview (apply:false) or write (apply:true)
 *   POST  /v1/schedule/clear      → un-schedule everything auto_scheduled=true
 *
 * The enable flag lives in users.prefs.autoSchedule.enabled (default false) so
 * it works across devices. POST /schedule/auto is 403 when the flag is off.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  can,
  isValidTimeZone,
  normalizeAutoSchedulePrefs,
  normalizeEmailPrefs,
  proposalHashOf,
  scheduleAutoInput,
  updateMePrefsInput,
  type SchedulePlacement,
  type ScheduleProposalResult,
  type ScheduleUnplaceable,
} from '@flowtick/shared';
import { mergeUserPrefs, publishEvent, scheduleRepo } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import type { AppDeps, AppEnv } from '../types';

function assertCanManage(c: Context<AppEnv>): void {
  if (!can(c.get('role'), 'personal.manage', { isOwner: true })) {
    throw new ApiError(403, 'forbidden', 'Requires permission: personal.manage');
  }
}

function tzOf(c: Context<AppEnv>): string {
  const tz = c.req.query('tz') ?? 'UTC';
  if (!isValidTimeZone(tz)) {
    throw new ApiError(400, 'invalid_request', `Unknown timezone: ${tz}`);
  }
  return tz;
}

function repoFor(deps: Pick<AppDeps, 'db'>, c: Context<AppEnv>) {
  return scheduleRepo(deps.db, {
    workspaceId: c.get('workspaceId'),
    userId: c.get('user').id,
    role: c.get('role'),
  });
}

export function scheduleRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/me/prefs — the caller's normalized preferences.
  app.get('/me/prefs', (c) => {
    const prefs = c.get('user').prefs;
    return c.json({
      autoSchedule: normalizeAutoSchedulePrefs(prefs),
      email: normalizeEmailPrefs(prefs),
    });
  });

  // PATCH /v1/me/prefs — shallow top-level merge (preserves unrelated keys).
  app.patch('/me/prefs', async (c) => {
    const patch = await parseBody(c, updateMePrefsInput);
    const merged = await mergeUserPrefs(deps.db, c.get('user').id, patch);
    return c.json({
      autoSchedule: normalizeAutoSchedulePrefs(merged),
      email: normalizeEmailPrefs(merged),
    });
  });

  // POST /v1/schedule/auto — preview or apply.
  app.post('/schedule/auto', async (c) => {
    assertCanManage(c);
    const prefs = normalizeAutoSchedulePrefs(c.get('user').prefs);
    if (!prefs.enabled) {
      throw new ApiError(403, 'forbidden', 'Auto-scheduling is disabled in settings');
    }
    const input = await parseBody(c, scheduleAutoInput);
    const repo = repoFor(deps, c);

    const now = new Date();
    const planned = await repo.plan(prefs, {
      now,
      horizonDays: input.horizonDays,
      tz: tzOf(c),
    });

    const placements: SchedulePlacement[] = planned.placements.map((p) => ({
      taskId: p.taskId,
      title: p.title,
      start: p.start.toISOString(),
      end: p.end.toISOString(),
      hadDueDate: p.hadDueDate,
      reason: p.reason,
    }));
    const unplaceable: ScheduleUnplaceable[] = planned.unplaceable.map((u) => ({
      taskId: u.taskId,
      title: u.title,
      reason: u.reason,
    }));
    const proposalHash = proposalHashOf(placements);

    let applied = false;
    if (input.apply) {
      // Stale-apply guard: the preview the user OK'd must still be current.
      if (input.proposalHash !== proposalHash) {
        throw new ApiError(
          409,
          'conflict',
          'The proposal changed since it was previewed — review it again',
        );
      }
      const ids = await repo.apply(planned.placements, planned.candidatesById);
      for (const id of ids) {
        await publishEvent(deps.sql, c.get('workspaceId'), {
          type: 'task.updated',
          entity: 'task',
          entityId: id,
        });
      }
      applied = true;
    }

    const result: ScheduleProposalResult = {
      applied,
      horizonDays: input.horizonDays,
      generatedAt: now.toISOString(),
      proposalHash,
      placements,
      unplaceable,
    };
    return c.json(result);
  });

  // POST /v1/schedule/clear — the escape hatch (works regardless of the flag).
  app.post('/schedule/clear', async (c) => {
    assertCanManage(c);
    const ids = await repoFor(deps, c).clear();
    for (const id of ids) {
      await publishEvent(deps.sql, c.get('workspaceId'), {
        type: 'task.updated',
        entity: 'task',
        entityId: id,
      });
    }
    return c.json({ cleared: ids.length });
  });

  return app;
}
