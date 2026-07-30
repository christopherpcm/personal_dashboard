/**
 * Two-way calendar sync — authenticated routes (behind auth + workspace gate):
 *   GET    /v1/calendar-sync/status
 *   POST   /v1/calendar-sync/:provider/connect      -> { authorizeUrl }
 *   POST   /v1/calendar-sync/accounts/:id/sync       (manual run)
 *   DELETE /v1/calendar-sync/accounts/:id            (disconnect)
 *   GET    /v1/calendar-sync/busy?from=&to=          (merged busy overlay)
 *
 * The unauthenticated OAuth callback lives in ./callback.ts (mounted before
 * the auth middleware). Tokens are NEVER returned by any route here.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  isCalendarProvider,
  normalizeCachedBusy,
  type BusyBlock,
  type CalendarAccountDto,
  type CalendarBusyDto,
  type CalendarConnectDto,
  type CalendarProvider,
  type CalendarSyncResultDto,
  type CalendarSyncStatusDto,
} from '@flowtick/shared';
import { isTokenEncryptionEnabled, calendarAccountsRepo, type CalendarAccountRow } from '@flowtick/db';
import { ApiError } from '../../errors';
import { assertUuid } from '../projects/context';
import {
  getCalendarSyncFetch,
  getMsTenant,
  getProviderCreds,
  providerConfigStatus,
  redirectUriFor,
} from '../../calendarSync/config';
import { oauthStateStore } from '../../calendarSync/oauthState';
import { getAdapter } from '../../calendarSync/providers';
import { syncAccount } from '../../calendarSync/syncEngine';
import type { AppDeps, AppEnv } from '../../types';

function toAccountDto(row: CalendarAccountRow): CalendarAccountDto {
  return {
    id: row.id,
    provider: row.provider,
    accountEmail: row.accountEmail,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastError: row.lastError,
    busyCount: normalizeCachedBusy(row.cachedBusy).busy.length,
  };
}

/** Path param -> validated provider (404 for anything unknown). */
function parseProvider(raw: string): CalendarProvider {
  if (!isCalendarProvider(raw)) {
    throw new ApiError(404, 'not_found', 'Unknown calendar provider');
  }
  return raw;
}

export function calendarSyncRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const repo = (c: Context<AppEnv>) =>
    calendarAccountsRepo(deps.db, c.get('workspaceId'), c.get('user').id);

  // GET /v1/calendar-sync/status
  app.get('/calendar-sync/status', async (c) => {
    const rows = await repo(c).all();
    const body: CalendarSyncStatusDto = {
      providers: providerConfigStatus(),
      accounts: rows.map(toAccountDto),
    };
    return c.json(body);
  });

  // POST /v1/calendar-sync/:provider/connect
  app.post('/calendar-sync/:provider/connect', (c) => {
    const provider = parseProvider(c.req.param('provider'));
    const creds = getProviderCreds(provider);
    if (!creds) {
      throw new ApiError(404, 'not_found', `${provider} calendar sync is not configured`);
    }
    // Connecting a calendar mints a LONG-LIVED refresh token for someone's
    // Google/Outlook account and stores it in our database. Without
    // TOKEN_ENCRYPTION_KEY that is written in PLAINTEXT (see tokenCrypto.ts) —
    // a third-party credential at rest, readable by any database read. Refuse
    // the connection outright in production rather than warning into a log
    // nobody reads. Dev is left alone so local testing still works.
    if (deps.isProd && !isTokenEncryptionEnabled()) {
      throw new ApiError(
        503,
        'internal',
        'Calendar sync is unavailable: the server has no TOKEN_ENCRYPTION_KEY, so ' +
          'provider tokens cannot be stored securely. Ask an administrator to set it.',
      );
    }
    const state = oauthStateStore.issue(c.get('user').id, c.get('workspaceId'), provider);
    const authorizeUrl = getAdapter(provider).authorizeUrl({
      clientId: creds.clientId,
      redirectUri: redirectUriFor(provider),
      state,
      tenant: provider === 'microsoft' ? getMsTenant() : undefined,
    });
    const body: CalendarConnectDto = { authorizeUrl };
    return c.json(body, 201);
  });

  // POST /v1/calendar-sync/accounts/:id/sync
  app.post('/calendar-sync/accounts/:id/sync', async (c) => {
    const id = assertUuid(c.req.param('id'), 'Calendar account');
    const r = repo(c);
    const row = await r.byId(id);
    if (!row) throw new ApiError(404, 'not_found', 'Calendar account not found');

    const outcome = await syncAccount(deps.db, row);
    const fresh = (await r.byId(id)) ?? row;
    const body: CalendarSyncResultDto = {
      account: toAccountDto(fresh),
      pushed: outcome.pushed,
      busy: outcome.busy,
    };
    return c.json(body);
  });

  // DELETE /v1/calendar-sync/accounts/:id
  app.delete('/calendar-sync/accounts/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'Calendar account');
    const r = repo(c);
    const row = await r.byId(id);
    if (!row) throw new ApiError(404, 'not_found', 'Calendar account not found');

    // Best-effort revoke — never blocks the disconnect.
    const creds = getProviderCreds(row.provider);
    if (creds) {
      try {
        await getAdapter(row.provider).revoke(
          {
            token: row.refreshToken ?? row.accessToken,
            creds,
            tenant: row.provider === 'microsoft' ? getMsTenant() : undefined,
          },
          getCalendarSyncFetch(),
        );
      } catch {
        /* ignore */
      }
    }
    await r.delete(id);
    return c.body(null, 204);
  });

  // GET /v1/calendar-sync/busy?from=&to=
  app.get('/calendar-sync/busy', async (c) => {
    const parseBound = (name: string): Date | null => {
      const raw = c.req.query(name);
      if (!raw) return null;
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) {
        throw new ApiError(400, 'invalid_request', `${name} must be an ISO date/datetime`);
      }
      return d;
    };
    const from = parseBound('from');
    const to = parseBound('to');

    const rows = await repo(c).all();
    const merged: BusyBlock[] = [];
    for (const row of rows) {
      for (const b of normalizeCachedBusy(row.cachedBusy).busy) {
        const start = new Date(b.start).getTime();
        const end = b.end ? new Date(b.end).getTime() : start;
        if (from && end < from.getTime()) continue;
        if (to && start >= to.getTime()) continue;
        // Do not leak provider event ids to the client.
        merged.push({ start: b.start, end: b.end, subject: b.subject ?? null });
      }
    }
    merged.sort((a, b) => a.start.localeCompare(b.start));
    const body: CalendarBusyDto = { busy: merged };
    return c.json(body);
  });

  return app;
}
